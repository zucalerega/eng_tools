"""System models (for admins, while they're tried out): a test stand's feed system, as Piper's Simulation mode builds it
from a P&ID, simulated against a test's data, to tune the model (CdAs, line losses, ullage heat transfer, collapse
factor) until it matches what was measured.

Piper keeps models, in its diagrams' drawings; Yorg runs them (api.py), with the test's channels cut to the run's window
(channels.py), on the site's simulation runner (yjsp_server/simulation/).
"""
