import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';
import 'package:image_picker/image_picker.dart';
import '../models/app_settings.dart';
import '../models/package_model.dart';
import '../models/user_model.dart';
import '../core/services/api_client.dart';
import '../core/services/billing_repository.dart';

class SettingsViewModel extends ChangeNotifier {
  SettingsViewModel(this._user) {
    _settings.shopName = _user.shopName;
    _settings.lastBillNumber = _user.invoiceCounter;
  }

  final _repository = BillingRepository.instance;
  final _api = ApiClient.instance;
  UserModel _user;
  AppSettings _settings = AppSettings();
  List<PackageModel> _packages = [...PackageModel.defaultPackages];
  bool _disposed = false;

  AppSettings get settings => _settings;
  List<PackageModel> get packages => List.unmodifiable(_packages);
  String get shopName => _user.shopName;
  bool get autoIncrement => _settings.autoIncrement;
  String get currencySymbol => _settings.currencySymbol;
  String? get logoPath => _user.logoUrl.isEmpty ? null : _user.logoUrl;

  Future<void> refresh() async {
    try {
      final profile =
          await _api.request('GET', '/auth/me') as Map<String, dynamic>;
      if (_disposed) return;
      final rows = await _repository.getSettings();
      if (_disposed) return;
      _user = UserModel.fromMap(profile);
      for (final row in rows) {
        if (row['type'] == 'app_settings') _settings = AppSettings.fromMap(row);
        if (row['type'] == 'service_packages') {
          _packages =
              (row['packages'] as List)
                  .map(
                    (row) => PackageModel.fromMap(row as Map<String, dynamic>),
                  )
                  .toList();
        }
      }
      _settings.shopName = _user.shopName;
      _settings.lastBillNumber = _user.invoiceCounter;
      notifyListeners();
    } catch (error) {
      debugPrint(error.toString());
    }
  }

  Future<void> _savePackages() async {
    await _repository.saveSettings('service_packages', {
      'packages': _packages.map((p) => p.toMap()).toList(),
    });
    if (!_disposed) notifyListeners();
  }

  // ==================== PACKAGE MANAGEMENT ====================

  Future<PackageModel> addPackage(
    String name, {
    String? description,
    double? comboPrice,
    List<PackageItem>? items,
  }) async {
    final newPkg = PackageModel(
      id: const Uuid().v4(),
      name: name.trim().isEmpty ? 'Custom Package' : name.trim(),
      description: description?.trim(),
      comboPrice: comboPrice,
      items: items ?? [],
    );
    _packages.add(newPkg);
    await _savePackages();
    return newPkg;
  }

  Future<void> updatePackage(PackageModel updatedPackage) async {
    final index = _packages.indexWhere((p) => p.id == updatedPackage.id);
    if (index != -1) {
      _packages[index] = updatedPackage;
      await _savePackages();
    }
  }

  Future<void> deletePackage(String packageId) async {
    _packages.removeWhere((p) => p.id == packageId);
    await _savePackages();
  }

  Future<void> addPackageItem(String packageId, PackageItem item) async {
    final index = _packages.indexWhere((p) => p.id == packageId);
    if (index != -1) {
      _packages[index].items.add(item);
      await _savePackages();
    }
  }

  Future<void> updatePackageItem(
    String packageId,
    int itemIndex,
    PackageItem item,
  ) async {
    final index = _packages.indexWhere((p) => p.id == packageId);
    if (index != -1 &&
        itemIndex >= 0 &&
        itemIndex < _packages[index].items.length) {
      _packages[index].items[itemIndex] = item;
      await _savePackages();
    }
  }

  Future<void> deletePackageItem(String packageId, int itemIndex) async {
    final index = _packages.indexWhere((p) => p.id == packageId);
    if (index != -1 &&
        itemIndex >= 0 &&
        itemIndex < _packages[index].items.length) {
      _packages[index].items.removeAt(itemIndex);
      await _savePackages();
    }
  }

  Future<void> resetToDefaultPackages() async {
    _packages = PackageModel.defaultPackages;
    await _savePackages();
  }

  Future<void> _updateProfile(Map<String, String> fields) async {
    final row =
        await _api.request('PUT', '/users/me', fields) as Map<String, dynamic>;
    if (_disposed) return;
    _user = UserModel.fromMap(row);
    _settings.shopName = _user.shopName;
    notifyListeners();
  }

  Future<void> updateShopName(String name) =>
      _updateProfile({'companyName': name});

  Future<void> uploadGalleryLogo() async {
    final image = await ImagePicker().pickImage(
      source: ImageSource.gallery, maxWidth: 800, maxHeight: 800, imageQuality: 85,
    );
    if (image == null || _disposed) return;
    final bytes = await image.readAsBytes();
    if (bytes.length > 2 * 1024 * 1024) throw Exception('Choose an image smaller than 2 MB');
    final contentType = bytes.length > 2 && bytes[0] == 255 && bytes[1] == 216
        ? 'image/jpeg' : 'image/png';
    final row = await _api.request('POST', '/users/me/logo', bytes, true, contentType)
        as Map<String, dynamic>;
    if (_disposed) return;
    _user = UserModel.fromMap(row);
    notifyListeners();
  }

  Future<void> updateLogo(String url) => _updateProfile({'logoUrl': url});

  Future<void> removeLogo() => updateLogo('');

  Future<void> updateCurrencySymbol(String symbol) async {
    await _repository.saveSettings('app_settings', {
      'currencySymbol': symbol,
      'autoIncrement': autoIncrement,
    });
    _settings.currencySymbol = symbol;
    if (!_disposed) notifyListeners();
  }

  Future<void> updateAutoIncrement(bool value) async {
    await _repository.saveSettings('app_settings', {
      'currencySymbol': currencySymbol,
      'autoIncrement': value,
    });
    _settings.autoIncrement = value;
    if (!_disposed) notifyListeners();
  }

  Future<void> clearAllData() async {
    final bills = await _repository.getBills();
    for (final bill in bills) {
      if (_disposed) return;
      await _repository.deleteBill(bill.billNumber);
    }
  }

  Future<String> exportAsJson() async => jsonEncode(
    (await _repository.getBills()).map((bill) => bill.toMap()).toList(),
  );

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}
