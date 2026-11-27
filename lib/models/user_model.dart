class UserModel {
  final String id;
  final String email;
  final String name;
  final String companyName;
  final String logoUrl;
  final int invoiceCounter;

  UserModel.fromMap(Map<String, dynamic> map)
    : id = map['_id'] as String,
      email = map['email'] as String,
      name = map['ownerName'] as String? ?? '',
      companyName = map['companyName'] as String? ?? '',
      logoUrl = map['logoUrl'] as String? ?? '',
      invoiceCounter = (map['invoiceCounter'] as num?)?.toInt() ?? 0;

  String get shopName =>
      companyName.trim().isEmpty ? 'Bill Store' : companyName;
}
