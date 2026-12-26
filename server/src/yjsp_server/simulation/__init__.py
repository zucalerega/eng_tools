"""System models, simulated: a fluid system's model run with FullFlow and ThermoProp, the site's for any app that runs
one (Yorg runs Piper's against a test's data; FullFlow its networks).

Each run is a separate process (runner.py), so a long simulation never slows the site, one that runs too long is
stopped, and one gone wrong is kept from taking the site down with it (runs.py). A run is a FullFlow script, which
script.py writes from the model (checked against catalog.py's parts by spec.py); only that process imports FullFlow,
running it (network.py, with library.py, components.py, and twophase.py, which the script imports as yorg_models; fit.py tunes a
model to a test). An app gives a run its model and its inputs; it imports nothing of an app's.
"""
