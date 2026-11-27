import 'package:flutter/foundation.dart';
import '../../models/invoice/bill.dart';
import 'api_client.dart';

enum ApiConnectionStatus { disconnected, connecting, connected, error }

class BillingRepository {
  static final instance = BillingRepository();
  final api = ApiClient.instance;
  final statusNotifier = ValueNotifier(ApiConnectionStatus.disconnected);

  Future<List<Bill>> getBills() async {
    statusNotifier.value = ApiConnectionStatus.connecting;
    try {
      final rows = await api.request('GET', '/bills') as List;
      statusNotifier.value = ApiConnectionStatus.connected;
      return rows
          .map((row) => Bill.fromMap(row as Map<String, dynamic>))
          .toList();
    } catch (_) {
      statusNotifier.value = ApiConnectionStatus.error;
      rethrow;
    }
  }

  Future<void> saveBill(Bill bill) async {
    await api.request(
      'PUT',
      '/bills/${Uri.encodeComponent(bill.billNumber)}',
      bill.toMap()..remove('userId'),
    );
  }

  Future<void> deleteBill(String number) async {
    await api.request('DELETE', '/bills/${Uri.encodeComponent(number)}');
  }

  Future<String> nextBillNumber() async {
    final data = await api.request('POST', '/bills/next-number') as Map;
    return data['billNumber'] as String;
  }

  Future<List<Map<String, dynamic>>> getSettings() async =>
      (await api.request('GET', '/settings') as List)
          .cast<Map<String, dynamic>>();

  Future<void> saveSettings(String type, Map<String, dynamic> data) async {
    await api.request('PUT', '/settings/$type', data);
  }
}
