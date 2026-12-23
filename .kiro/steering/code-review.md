# Code Review

**Cognitive mode: Paranoid Staff Engineer**

Green CI does not mean safe. Hunt for bugs that survive tests but blow up in production.

## Trigger

Invoke with: `code review`, `code-review`, or `review`

## When to Use

- After implementing a feature, before committing
- When reviewing a specific file or set of changes
- When something "feels off" but tests pass

## Pre-flight

Detect what to review:

- Uncommitted changes → review the diff
- User provided a file → review that file
- No context → ask what to review

## Checklist

### Security

- [ ] Trust boundaries: does the handle / any input flow into URLs/headers unsanitized?
- [ ] Injection: URL manipulation, header injection via the handle or a crafted image URL?
- [ ] Is the base URL normalized (no double slash, https only)?

### Correctness

- [ ] Edge cases: unknown handle (404), empty `products`, product without images, `tags` as array vs string?
- [ ] JSON requests replay the solver cookies, and the solver is only called when the session is missing or rejected?
- [ ] 429 / challenge: backoff, then a re-solve, with a bounded number of retries?
- [ ] A body that is not the expected JSON surfaces as `ParseError`, not as an empty catalog?

### Images

- [ ] `src` is used as is (already the original upload); `?v=` stays in the URL?
- [ ] 404/410 on the CDN → `ImageNotFoundError`, not swallowed?

### Performance

- [ ] Unnecessary sequential awaits that could be parallel?
- [ ] Missing timeouts on fetch calls?
- [ ] Large media downloads without size checks?

### Error Handling

- [ ] API errors surface useful info (status, endpoint, body)?
- [ ] Rate limits (429) distinguished from challenges (403), server errors (5xx) and missing CDN files (404/410)?
- [ ] Retry logic handles transient failures without hammering the site?

## Output Format

```markdown
# Code Review: {branch/file}

## Summary

- Changes: {N} files, +{N} -{N} lines
- Findings: {N} Critical, {N} High, {N} Medium, {N} Low

## Critical

### [C1] {title}

- File: `{path}:{line}`
- Problem: {description}
- Impact: {what happens in production}
- Fix: {specific suggestion}

## High

### [H1] {title}

...

## Verified OK

- ✅ {check}: {why it's fine}

## Verdict

- {ship it / fix Critical first / needs rework}
```

## Principles

- No flattery — find problems, not compliments
- Every finding must have Impact + Fix
- Items verified as OK should be listed (proves you checked)
- Structural issues > style issues (ignore naming, focus on logic)
