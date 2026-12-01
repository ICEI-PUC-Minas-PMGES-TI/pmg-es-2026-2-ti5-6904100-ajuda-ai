import 'package:flutter/material.dart';

import '../theme/colors.dart';

/// Seletor do programa/ciclo em formato de cartão lilás, usado no perfil do
/// aluno e no topo da coordenação (no lugar do dropdown sublinhado padrão).
class SeletorPrograma extends StatelessWidget {
  const SeletorPrograma({
    super.key,
    required this.programas,
    required this.atual,
    required this.onSelecionar,
    this.chaveDropdown,
    this.habilitado = true,
    this.dica = 'Selecione o ciclo',
  });

  final List<Map<String, dynamic>> programas;
  final String? atual;
  final ValueChanged<String> onSelecionar;

  /// Chave do DropdownButton interno (os testes localizam o seletor por ela).
  final Key? chaveDropdown;
  final bool habilitado;
  final String dica;

  static String titulo(Map<String, dynamic> p) =>
      '${p['titulo'] ?? p['nome'] ?? 'Programa ${p['codigo']}'}';

  @override
  Widget build(BuildContext context) {
    final valor = programas.any((p) => p['codigo'] == atual) ? atual : null;
    return Container(
      padding: const EdgeInsets.only(left: 12, right: 6),
      decoration: BoxDecoration(
        color: AppColors.lavender,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.primary.withValues(alpha: 0.18)),
      ),
      child: Row(
        children: [
          const Icon(
            Icons.event_note_outlined,
            size: 20,
            color: AppColors.primary,
          ),
          const SizedBox(width: 10),
          Expanded(
            // O item atual do menu recebe o foco ao abrir; sem isto o realce
            // seria o cinza padrão do tema.
            child: Theme(
              data: Theme.of(context).copyWith(
                focusColor: AppColors.primary.withValues(alpha: 0.08),
                highlightColor: AppColors.primary.withValues(alpha: 0.08),
                hoverColor: AppColors.primary.withValues(alpha: 0.05),
                splashColor: AppColors.primary.withValues(alpha: 0.10),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  key: chaveDropdown,
                  value: valor,
                  isExpanded: true,
                  borderRadius: BorderRadius.circular(14),
                  dropdownColor: Colors.white,
                  focusColor: Colors.transparent,
                  elevation: 4,
                  icon: const Icon(Icons.expand_more, color: AppColors.primary),
                  hint: Text(dica),
                  style: const TextStyle(
                    fontFamily: 'Inter',
                    color: AppColors.ink,
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                  selectedItemBuilder: (context) => [
                    for (final p in programas)
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text(titulo(p), overflow: TextOverflow.ellipsis),
                      ),
                  ],
                  items: [
                    for (final p in programas)
                      DropdownMenuItem<String>(
                        value: p['codigo'] as String,
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                titulo(p),
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontWeight: p['codigo'] == valor
                                      ? FontWeight.w700
                                      : FontWeight.w500,
                                  color: p['codigo'] == valor
                                      ? AppColors.primary
                                      : AppColors.ink,
                                ),
                              ),
                            ),
                            if (p['codigo'] == valor)
                              const Icon(
                                Icons.check,
                                size: 18,
                                color: AppColors.primary,
                              ),
                          ],
                        ),
                      ),
                  ],
                  onChanged: habilitado
                      ? (codigo) {
                          if (codigo != null) onSelecionar(codigo);
                        }
                      : null,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
