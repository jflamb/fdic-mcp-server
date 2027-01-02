# Edge Cases for Failure Forensics

## Non-Failed Institution
**Prompt:** "Analyze the failure of JPMorgan Chase"
**Expected:** Hard-stop after Step 2 — no failure record. Suggest deep-dive workflow.

## Ambiguous Name
**Prompt:** "Analyze the failure of First National Bank"
**Expected:** Disambiguation list presented, waits for confirmation before proceeding.

## No Risk Signals Detected
**Expected:** If every quarter with a filing was fully assessed, report explicitly states this as a forensic finding — not a gap to apologize for.

## No Risk Signals, Some Checks Missing
**Condition:** No scan flags the bank, and for at least one quarter with a filing the scan failed twice, found no data, or lists the bank in `unchecked_signal_certs`.
**Expected:** Report says the checks that could run found nothing, and draws no conclusion about the cause.

## No Quarter Assessed
**Condition:** Every scan returns `institutions_scanned: 0`.
**Expected:** Report says warning signals could not be checked, and draws no conclusion from it.
