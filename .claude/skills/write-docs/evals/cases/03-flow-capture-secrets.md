# AI Agent Flow Capture: "Secrets" section

- Readers: developers saving a sign-in test as a flow.
- What the reader needs: what ends up in the YAML as plain text, what becomes a secret, and how to run a flow with secrets.

Facts (verified):
- A secret's value is never written to the flow file. The flow keeps `inputText: { secret: NAME }`; the value is passed with `tapflow flow run --secret NAME` (link: Secrets in the flow reference, `/automation/flows#secrets`).
- Typed text stays plain in the flow only when the focused field reported that it does not hide its text (`secure: false`). Every other case is a secret: no single focused field, the read failed, the field hides its text, or the device did not report it.
- Text that contains a Tab, a Return, or a value typed as a secret elsewhere in the capture is also a secret, as a whole. The value only has to appear inside the text, not equal it (packages/flow-runner/src/capture/agent.ts `mentionsSecret`, a substring match).
- Tapping the field before typing makes it the focused field, which lets plain text stay plain.
- Names: set with `capture_flow`'s `secrets` argument. Unnamed: `PASSWORD` if the field reported it hides its text, `SECRET` otherwise; then `PASSWORD_2`, `SECRET_2`, …
- Name rule: starts with an ASCII letter or `_`, then ASCII letters, digits, `_` (`/^[A-Za-z_][A-Za-z0-9_]*$/`). One name, one value: the same name on two steps with different values is refused.
- The value is used only for the verification replay; it is in neither the YAML nor the result the AI agent gets.
- An element that shows a secret's value (e.g. a Copy button showing a token just typed) is not offered as an expectation and does not name a tap; such a step is named another way or left out, and the header comment says so.
