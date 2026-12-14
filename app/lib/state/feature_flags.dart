/// DeepSeek account sign-in is part of the supported account/provider flow.
/// Keep the compile-time override for builds that intentionally disable it.
bool accountSignInEnabled = const bool.fromEnvironment('DSH_ACCOUNT_SIGN_IN', defaultValue: true);
