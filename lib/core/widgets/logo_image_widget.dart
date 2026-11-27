import 'package:flutter/material.dart';

class LogoImageWidget extends StatelessWidget {
  final String? path;
  final double width;
  final double height;
  final BoxFit fit;
  final Widget fallback;

  const LogoImageWidget({
    super.key,
    this.path,
    required this.width,
    required this.height,
    this.fit = BoxFit.cover,
    required this.fallback,
  });

  @override
  Widget build(BuildContext context) {
    final url = path;
    if (url == null || url.isEmpty) return fallback;
    return Image.network(url, width: width, height: height, fit: fit,
      errorBuilder: (context, error, stack) => fallback);
  }
}
