---
'@tapflowio/ios-agent': patch
---

On iOS, typing into a web view with no input focused fails instead of passing (#1454). A web view answered as one field whether or not an input in it had focus, so `inputText` there reported done with nothing typed. The app observer now asks the page what it has focused: nothing editable fails the step as "no text field has focus", a text input or textarea is read like a native field (so a paste into it is confirmed), and a secret stays secret: a password, one-time-code or card field by type or autofill hint, a field masked by CSS or a font, or one whose name or id says pin, otp or cvc. Inputs inside a web component's open shadow root are read too. Flow Capture now records typing into a web text field as the text it read, where it used to ask for the value as a secret.
