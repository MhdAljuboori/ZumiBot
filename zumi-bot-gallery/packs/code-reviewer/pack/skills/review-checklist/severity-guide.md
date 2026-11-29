# Severity guide

Give each finding one level.

- **Blocker**: the change breaks something that works today, loses or corrupts data, or opens a security hole. It must be fixed before merging.
- **Major**: a real bug or gap that shows up in normal use, such as a missing error path or a missing test for the main behaviour. It should be fixed before merging.
- **Minor**: works, but is harder to read, extend or test than it needs to be. Fix it if it is cheap.
- **Note**: a question or an observation, with no change asked for.

When unsure between two levels, pick the lower one and say why you were unsure.
