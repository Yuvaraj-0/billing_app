import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'core/theme/app_theme.dart';
import 'viewmodels/auth_viewmodel.dart';
import 'viewmodels/bill_form_viewmodel.dart';
import 'viewmodels/history_viewmodel.dart';
import 'viewmodels/settings_viewmodel.dart';
import 'views/auth/auth_page.dart';
import 'views/home/main_shell.dart';

void main() => runApp(const BillStoreApp());

class BillStoreApp extends StatelessWidget {
  const BillStoreApp({super.key});

  Widget _app(Widget home) => MaterialApp(
    title: 'Bill Store',
    debugShowCheckedModeBanner: false,
    theme: AppTheme.darkTheme,
    home: home,
  );

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (_) => AuthViewModel()..checkAuthStatus(),
      child: Consumer<AuthViewModel>(
        builder: (context, auth, _) {
          if (auth.restoring) {
            return _app(
              const Scaffold(
                body: Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [Text('Bill Store'), CircularProgressIndicator()],
                  ),
                ),
              ),
            );
          }
          final user = auth.currentUser;
          if (user == null) return _app(const AuthPage());
          return MultiProvider(
            key: ValueKey(user.id),
            providers: [
              ChangeNotifierProvider(create: (_) => BillFormViewModel()),
              ChangeNotifierProvider(
                create: (_) => HistoryViewModel()..loadBills(userId: user.id),
              ),
              ChangeNotifierProvider(
                create: (_) => SettingsViewModel(user)..refresh(),
              ),
            ],
            child: _app(const MainShell()),
          );
        },
      ),
    );
  }
}
