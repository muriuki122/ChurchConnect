import 'dart:io';

class AppConfig {
  AppConfig._();

  static const String configuredWebAppUrl = String.fromEnvironment(
    'WEB_APP_URL',
    defaultValue: '',
  );

  static String get defaultWebAppUrl {
    if (configuredWebAppUrl.trim().isNotEmpty) {
      return configuredWebAppUrl.trim();
    }
    if (Platform.isAndroid) {
      return 'http://10.0.2.2:4000/member.html';
    }
    return 'http://127.0.0.1:4000/member.html';
  }

}
