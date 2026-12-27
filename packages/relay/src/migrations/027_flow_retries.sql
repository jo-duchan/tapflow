-- The attempts `flow run --retries` made after a flow's first one failed (#1212), as a JSON list. The row's steps,
-- message and screenshot are the first attempt's; `status` is how the flow ended, so `passed` with retries is a flaky
-- flow. NULL when it was run once.
ALTER TABLE flow_run_flows ADD COLUMN retries_json TEXT;
