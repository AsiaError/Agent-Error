import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// First screen on a fresh install.
///
/// The runtime setup continues through the existing onboarding flow, but the
/// welcome page itself is intentionally quiet: no blocking button, usage
/// notice, slogan, glow, or animated branding. It advances after the first
/// frame so setup can continue without requiring a tap.
class WelcomePage extends StatefulWidget {
  const WelcomePage({super.key, required this.onStart});

  final VoidCallback onStart;

  @override
  State<WelcomePage> createState() => _WelcomePageState();
}

class _WelcomePageState extends State<WelcomePage> {
  bool _advanced = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _advanced) return;
      _advanced = true;
      widget.onStart();
    });
  }

  @override
  Widget build(BuildContext context) {
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.white,
        systemNavigationBarColor: Colors.white,
        statusBarIconBrightness: Brightness.dark,
        systemNavigationBarIconBrightness: Brightness.dark,
        statusBarBrightness: Brightness.light,
      ),
      child: Scaffold(
        backgroundColor: Colors.white,
        body: SafeArea(
          child: Center(
            child: Text(
              'welcome to Agent Error for scan testing development',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                color: Colors.black,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
