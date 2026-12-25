import 'package:flutter/material.dart';

import 'screens/web_app_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ChurchConnectApp());
}

class ChurchConnectApp extends StatelessWidget {
  const ChurchConnectApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Church Connect',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        brightness: Brightness.dark,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF6D4DE0),
          brightness: Brightness.dark,
        ),
      ),
      home: const WebAppScreen(),
    );
  }
}
