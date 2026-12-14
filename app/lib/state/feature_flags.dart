/// The DeepSeek account sign-in stays off until the multi-provider sign-in
/// exists: the app shows 「Sign in your AI account」, which explains what is
/// coming, and the API key stays the way to connect. Tests turn it on to
/// exercise the engine's sign-in.
bool accountSignInEnabled = const bool.fromEnvironment('DSH_ACCOUNT_SIGN_IN');
