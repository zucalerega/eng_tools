"""System models (for admins, while they're tried out): a test stand's feed system, simulated against a test's data, to
tune the model (CdAs, line losses, ullage heat transfer, collapse factor) until it matches what was measured.

Its client, Piper's Simulation mode, has gone (FullFlow's networks took its place); the API stays, as APIs do. Yorg
keeps no models: it runs what it's given (api.py), with the test's channels cut to the run's window (channels.py), on
the site's simulation runner (yjsp_server/simulation/).
"""
