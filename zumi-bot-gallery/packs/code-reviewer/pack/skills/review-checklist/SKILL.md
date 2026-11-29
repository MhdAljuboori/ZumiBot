---
name: review-checklist
description: A short checklist for reviewing a code change, covering correctness, error handling, security, tests and readability. Use it when asked to review code, a diff or a pull request.
---
# Review checklist

Work through these in order. Skip a line that does not apply, and note it if you could not check it.

## Correctness

- Does the code do what the change says it does, including the edge cases (empty input, one item, many items, a missing value)?
- Are loop bounds, comparisons and off-by-one cases right?
- Does a changed function still satisfy everything that calls it? Search for the callers.
- Can two things run at once and step on each other (shared state, a race, a double submit)?

## Errors and failure

- What happens when a call fails, times out or returns something unexpected? Is the error handled where it can be, and not swallowed?
- Is anything left half done when a step fails (a partial write, an open handle, a lock)?

## Security

- Is input from outside (a request, a file, an environment variable) checked before it is used in a path, a query, a command or HTML?
- Does a secret, a token or a personal detail reach a log, an error message or a URL?
- Does a new permission or endpoint give more access than the feature needs?

## Tests

- Is the new behaviour covered, including the failure case?
- Would the test fail if the code were wrong, or does it only repeat the implementation?

## Readability

- Can you tell what each new name means without reading its body?
- Is there dead code, a leftover debug line or a comment that no longer matches the code?

Rate every finding with [severity-guide.md](severity-guide.md).
