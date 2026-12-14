# Copilot instructions

## Test verification

For any change that could affect tests, run the full Jest unit suite (`npm test -- --runInBand`) before declaring the work complete. Focused tests are useful during iteration but do not replace the full unit suite. Fix failures caused by the change, rerun the full suite, and report its result. Playwright integration tests are not always required; if they were not run, say so in the final response so the user can decide whether to run them.
