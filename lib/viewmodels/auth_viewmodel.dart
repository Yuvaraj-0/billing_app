import 'package:flutter/foundation.dart';
import '../core/services/auth_service.dart';
import '../models/user_model.dart';

class AuthViewModel extends ChangeNotifier {
  final _service = AuthService();
  UserModel? _currentUser;
  bool _isLoading = false;
  bool _restoring = true;
  String? _errorMessage;

  UserModel? get currentUser => _currentUser;
  bool get isAuthenticated => _currentUser != null;
  bool get isLoading => _isLoading;
  bool get restoring => _restoring;
  String? get errorMessage => _errorMessage;

  Future<void> checkAuthStatus() async {
    try {
      _currentUser = await _service.restore();
    } catch (error) {
      _errorMessage = error.toString();
    } finally {
      _restoring = false;
      notifyListeners();
    }
  }

  Future<bool> _authenticate(String action, Map<String, String> input) async {
    _isLoading = true;
    _errorMessage = null;
    notifyListeners();
    try {
      _currentUser = await _service.authenticate(action, input);
      return true;
    } catch (error) {
      _errorMessage = error.toString();
      return false;
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<bool> login({required String email, required String password}) =>
      _authenticate('login', {'email': email, 'password': password});

  Future<bool> signup({
    required String name,
    required String email,
    required String password,
    required String shopName,
  }) => _authenticate('signup', {
    'ownerName': name,
    'email': email,
    'password': password,
    'companyName': shopName,
  });

  void clearError() {
    _errorMessage = null;
    notifyListeners();
  }

  Future<void> logout() async {
    try {
      await _service.logout();
    } catch (error) {
      _errorMessage = error.toString();
    } finally {
      _currentUser = null;
      notifyListeners();
    }
  }

  Future<void> resetPassword(String action, Map<String, String> input) =>
      _service.reset(action, input);
}
