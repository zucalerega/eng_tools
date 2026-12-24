"""Reading Caliper's 3D models ahead: the server makes each SolidWorks part's and assembly's model from its file once
it's checked in, in a thread of its own, so that Caliper has it when the file's first opened, and a big assembly needn't
wait for hundreds of parts to be read while someone watches. Which versions, and making each, are the vault's
(vault.caliper_unread, vault.read_ahead); this is when.

One at a time, so that of the two files the server reads at once, one turn is left for whoever's looking; and after
each it rests for as long as the read took, as reading is Python's work and shares the server's one interpreter with
every request. A version waits a while after its check-in, since Vault for SolidWorks makes its own model of what it
checks in a moment later, and the server's would only be thrown away. What couldn't be read isn't tried again until
the server restarts: a version's bytes never change, so neither does that (a newer reader comes with a restart).

What's being read is noted on disk until it's done, in case the server dies of it: a file that takes all the memory
there is gets the server killed, and as the newest unread one, it would be the first read again at every start, and take
the site down every time. A server that finds another's note leaves that version alone, until a newer reader's out or
someone opens it. (A server that died of something else in the middle of a read leaves that version alone too, which
costs its first look a wait.)
"""

import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session, sessionmaker

from ..db import utcnow
from ..errors import ApiError, Conflict
from . import solidworks, vault
from .storage import BlobStore

log = logging.getLogger(__name__)

GRACE = timedelta(minutes=10)  # after a check-in, for Vault for SolidWorks to make its own
IDLE = 300.0  # seconds between looks for something to read, when there was nothing
REST = (1.0, 60.0)  # seconds' rest after a read, at least and at most

Key = tuple[int, int]  # a version: its file's id, and its number


class _Notes:
    """The versions being read, or being read when a server died, on disk: this reader's (solidworks.READER) only, as
    a newer one may do better."""

    def __init__(self, path: Path):
        self.path = path

    def all(self) -> set[Key]:
        try:
            notes = json.loads(self.path.read_text())
            return {(int(file_id), int(version)) for reader, file_id, version in notes if reader == solidworks.READER}
        except FileNotFoundError:
            return set()
        except (ValueError, TypeError):  # cut off, as when the machine itself went down
            log.warning("The notes of what 3D models were being read (%s) can't be read, so they're dropped", self.path)
            return set()

    def add(self, key: Key) -> None:
        self._write(self.all() | {key})

    def remove(self, key: Key) -> None:
        notes = self.all()
        if key in notes:
            self._write(notes - {key})

    def _write(self, keys: set[Key]) -> None:
        temp = self.path.with_suffix(".part")
        with temp.open("w") as file:
            json.dump([(solidworks.READER, *key) for key in sorted(keys)], file)
            file.flush()
            os.fsync(file.fileno())  # it's there however the server goes down
        os.replace(temp, self.path)


class Reader:
    """Reads models ahead, from the server's start to its stop."""

    def __init__(self, sessions: sessionmaker[Session], store: BlobStore, grace: timedelta = GRACE):
        self.sessions, self.store, self.grace = sessions, store, grace
        self._notes = _Notes(store.root / "reading-ahead.json")
        self._tried = self._notes.all()  # read, or found unreadable, or what a server before this one died reading
        for file_id, version in sorted(self._tried):
            log.warning(
                "The server went down while it read the 3D model of file %s v%s ahead: not reading it ahead again",
                file_id,
                version,
            )
        self._reading: Key | None = None
        self._noting = threading.Lock()  # held to change what's being read, and its note
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="caliper-reader", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=5)
        self._done()  # a read that's cut off now is cut off by the stop, not by its file

    def _run(self) -> None:
        wait = 0.0
        while not self._stop.wait(wait):
            started = time.monotonic()
            try:
                read = self.step()
            except Exception:  # a bad look mustn't stop the next ones
                log.exception("Reading 3D models ahead failed")
                read = False
            wait = min(max(time.monotonic() - started, REST[0]), REST[1]) if read else IDLE

    def _begin(self, key: Key) -> bool:
        """Note what's about to be read. Not once the server's stopping: nothing would take the note back."""
        with self._noting:
            if self._stop.is_set():
                return False
            self._notes.add(key)
            self._reading = key
            return True

    def _done(self) -> None:
        with self._noting:
            if self._reading is not None:
                self._notes.remove(self._reading)
                self._reading = None

    def step(self, at: datetime | None = None) -> bool:
        """Read the newest version that wants a model, of those checked in long enough before now (at). Whether there
        was one: not when there's nothing to read, or the server's busy reading for people, whose turn comes first."""
        with self.sessions() as db:
            before = (at or utcnow()) - self.grace
            waiting = [key for key in vault.caliper_unread(db, self.store, before) if key not in self._tried]
            if not waiting:
                return False
            file_id, version = waiting[0]
            if not self._begin((file_id, version)):
                return False
            try:
                vault.read_ahead(db, self.store, file_id, version)
            except Conflict:
                return False
            except ApiError as e:  # unreadable, or gone meanwhile: Caliper says why when it's opened
                log.info("No 3D model read ahead of file %s v%s: %s", file_id, version, e.message)
            except Exception:
                self._tried.add((file_id, version))  # whatever it is, not again and again
                raise
            finally:
                self._done()
            self._tried.add((file_id, version))
            return True
