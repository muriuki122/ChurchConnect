import 'package:flutter_test/flutter_test.dart';

import 'package:church_connect_mobile/config/app_config.dart';

void main() {
  test('uses the complete member web app entry point', () {
    expect(AppConfig.defaultWebAppUrl, contains('/member.html'));
  });
}
