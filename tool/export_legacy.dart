import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:hive_flutter/hive_flutter.dart';
import 'package:share_plus/share_plus.dart';

import 'package:bill_store/models/app_settings.dart';
import 'package:bill_store/models/invoice/bill.dart';
import 'package:bill_store/models/invoice/bill_item.dart';

void main() => runApp(const MaterialApp(home: LegacyExport()));

class LegacyExport extends StatefulWidget {
  const LegacyExport({super.key});

  @override
  State<LegacyExport> createState() => _LegacyExportState();
}

class _LegacyExportState extends State<LegacyExport> {
  bool _busy = false;
  String? _status;

  Future<void> _export() async {
    setState(() => _busy = true);
    try {
      await Hive.initFlutter();
      if (!Hive.isAdapterRegistered(0)) Hive.registerAdapter(BillAdapter());
      if (!Hive.isAdapterRegistered(1)) Hive.registerAdapter(BillItemAdapter());
      if (!Hive.isAdapterRegistered(2)) {
        Hive.registerAdapter(AppSettingsAdapter());
      }
      final auth = await Hive.openBox('auth_box');
      final bills = await Hive.openBox<Bill>('bills');
      final settings = await Hive.openBox<AppSettings>('settings');
      final packages = await Hive.openBox('packages_box');
      final users =
          (auth.get('users_cache') as Map? ?? {}).values
              .map((value) => value is String ? jsonDecode(value) : value)
              .toList();
      final output = {
        'users': users,
        'bills':
            bills.values
                .map((bill) => bill.toMap()..remove('updatedAt'))
                .toList(),
        'settings': [
          for (final key in settings.keys.whereType<String>())
            {
              ...settings.get(key)!.toMap()..remove('updatedAt'),
              'type': 'app_settings',
              if (key.startsWith('settings_')) 'userId': key.substring(9),
            },
          for (final key in packages.keys.whereType<String>())
            if (key.startsWith('packages_') && packages.get(key) is List)
              {
                'type': 'service_packages',
                'userId': key.substring(9),
                'packages': [
                  for (final item in packages.get(key) as List)
                    if (item is Map || item is String)
                      item is String ? jsonDecode(item) : item,
                ],
              },
        ],
      };
      const filename = 'bill-store-legacy.json';
      await Share.shareXFiles(
        [
          XFile.fromData(
            Uint8List.fromList(utf8.encode(jsonEncode(output))),
            name: filename,
            mimeType: 'application/json',
          ),
        ],
        fileNameOverrides: [filename],
      );
      _status =
          'Export prepared. Store it privately and transfer it to the migration operator.';
    } catch (error) {
      _status = 'Export failed: $error';
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Bill Store legacy export')),
    body: Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'This export contains account password hashes and customer data. Store it privately.',
            ),
            FilledButton(
              onPressed: _busy ? null : _export,
              child: const Text('Export local data'),
            ),
            if (_status != null) Text(_status!),
          ],
        ),
      ),
    ),
  );
}
