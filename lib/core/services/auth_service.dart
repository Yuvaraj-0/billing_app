import '../../models/user_model.dart';
import 'api_client.dart';

class AuthService {
  final _api = ApiClient.instance;

  Future<UserModel> me() async => UserModel.fromMap(
    await _api.request('GET', '/auth/me') as Map<String, dynamic>,
  );

  Future<UserModel?> restore() async {
    try {
      if (!await _api.restore()) return null;
      return await me();
    } on ApiException catch (error) {
      if (error.status == 401 || error.status == 0) return null;
      rethrow;
    }
  }

  Future<UserModel> authenticate(
    String action,
    Map<String, String> input,
  ) async {
    final tokens =
        await _api.request('POST', '/auth/$action', input, false) as Map;
    await _api.accept(tokens);
    return me();
  }

  Future<void> logout() => _api.logout();

  Future<void> reset(String action, Map<String, String> input) async {
    await _api.request('POST', '/auth/$action-password', input, false);
  }
}
