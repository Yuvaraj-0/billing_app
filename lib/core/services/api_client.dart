import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

class ApiException implements Exception {
  final int status;
  final String message;
  ApiException(this.status, this.message);

  @override
  String toString() => message;
}

class ApiClient {
  static final instance = ApiClient();
  static const _storage = FlutterSecureStorage();
  static const _key = 'bill_store_refresh';
  static const _base = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://billing-app-scbj.onrender.com',
  );
  String? _access, _refresh;
  Future<void>? _refreshing;
  int _sessionVersion = 0;

  Future<bool> restore() async {
    if (!kIsWeb) _refresh = await _storage.read(key: _key);
    if (_refresh == null) return false;
    await _renew();
    return true;
  }

  Future<void> accept(Map response) async {
    _access = response['accessToken'] as String;
    _refresh = response['refreshToken'] as String;
    if (!kIsWeb) await _storage.write(key: _key, value: _refresh);
  }

  Future<void> logout() async {
    _sessionVersion++;
    try {
      await _refreshing;
      if (_refresh != null) {
        await request('POST', '/auth/logout', {
          'refreshToken': _refresh,
        }, false);
      }
    } finally {
      _access = _refresh = null;
      if (!kIsWeb) await _storage.delete(key: _key);
    }
  }

  Future<void> _renew() async {
    final token = _refresh;
    if (token == null) throw ApiException(401, 'Sign in required');
    try {
      await accept(
        await request('POST', '/auth/refresh', {'refreshToken': token}, false)
            as Map,
      );
    } on ApiException catch (error) {
      if (error.status == 401) {
        _access = _refresh = null;
        if (!kIsWeb) await _storage.delete(key: _key);
      }
      rethrow;
    }
  }

  Future<dynamic> request(
    String method,
    String path, [
    Object? body,
    bool authenticated = true,
    String? contentType,
  ]) async {
    final base = Uri.tryParse(_base);
    if (base == null ||
        base.host.isEmpty ||
        (base.scheme != 'https' &&
            !(kDebugMode &&
                base.scheme == 'http' &&
                ['localhost', '127.0.0.1', '10.0.2.2'].contains(base.host)))) {
      throw ApiException(0, 'Configure an HTTPS API_BASE_URL');
    }
    final previous = _access;
    final session = _sessionVersion;
    Future<http.Response> send() async {
      if (authenticated && session != _sessionVersion) {
        throw ApiException(401, "Session changed");
      }
      final req = http.Request(method, base.resolve(path));
      if (authenticated && _access != null) {
        req.headers['Authorization'] = 'Bearer $_access';
      }
      if (body != null) {
        req.headers['Content-Type'] = contentType ?? 'application/json';
        if (contentType != null) {
          req.bodyBytes = body as List<int>;
        } else {
          req.body = jsonEncode(body);
        }
      }
      final response = await req.send().timeout(const Duration(seconds: 20));
      return http.Response.fromStream(
        response,
      ).timeout(const Duration(seconds: 20));
    }

    var response = await send();
    if (response.statusCode == 401 &&
        authenticated &&
        _refresh != null &&
        session == _sessionVersion) {
      if (_access == previous) {
        _refreshing ??= _renew().whenComplete(() => _refreshing = null);
        await _refreshing;
      }
      response = await send();
    }
    dynamic data;
    try {
      data = jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      throw ApiException(response.statusCode, 'API request failed');
    }
    if (response.statusCode >= 400) {
      throw ApiException(
        response.statusCode,
        data is Map
            ? data['error']?.toString() ?? 'API request failed'
            : 'API request failed',
      );
    }
    return data;
  }
}
