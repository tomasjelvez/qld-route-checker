# AI review log

Real cases from reviewing AI-generated code in this project. Each entry is written by the author,
never by the AI. Entries are not invented: if nothing went wrong in a phase, the log says so.

Questions applied in every phase:

1. **Requirement:** does it solve what the phase asks, or something similar?
2. **Tests:** do they test the requirement, or just repeat what the code does?
3. **Dependencies and APIs:** do they exist, and are they in the official documentation?
4. **Edge cases:** nulls, units, swapped coordinates, exact limits and external failures.
5. **Security:** inputs, SQL, secrets and error messages.
6. **Simplicity:** is there duplicated code, or code nobody asked for?

## Template

```
## Date - Phase
- What the AI produced:
- What was wrong or risky:
- How I found it:
- What I changed:
- Test that now covers it:
```

## Entries

<!-- Add entries below. -->
