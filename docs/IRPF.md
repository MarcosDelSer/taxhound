# IRPF: qué calcula TaxHound y qué no

**No es asesoramiento fiscal, no sustituye a un asesor o gestor y no presenta nada.** Es una cuenta
orientativa para revisar.

Normas consultadas en el BOE y en la AEAT el 29-12-2026. Pueden cambiar después.

## Qué calcula

El apartado I del [modelo 130](https://sede.agenciatributaria.gob.es/Sede/impuestos-tasas/impuesto-sobre-renta-personas-fisicas/modelo-130-irpf______esionales-estimacion-directa-fraccionado_/instrucciones.html):
autónomos en estimación directa, con actividades que no son del campo ni de la pesca. Cada trimestre
suma **desde el 1 de enero**.

| Casilla | Cuenta |
|---|---|
| 01 y 02 | Ingresos y gastos deducibles desde el 1 de enero. En la 02 entran la amortización que indiques y los gastos de difícil justificación |
| 03 | 01 − 02 |
| 04 | Porcentaje sobre la 03. Si la 03 es negativa, 0 |
| 05 | Suma de las casillas 07 **positivas** de los trimestres anteriores |
| 06 | Retenciones desde el 1 de enero |
| 07 | 04 − 05 − 06 |
| 12 | La 07; si es negativa, 0 |
| 13 | Minoración según el rendimiento neto del año anterior |
| 14 | 12 − 13 |
| 15 | Resultados negativos anteriores del mismo año aún sin usar, como mucho el importe de la 14 |
| 17 y 19 | 14 − 15 |

## Reglas por año

| Año | Porcentaje | Difícil justificación (solo simplificada) |
|---|---|---|
| 2024 y 2025 | 20 % | 5 %, máximo 2.000 € al año |
| 2026, 1T a 3T | 20 % | 5 %, máximo 2.000 € |
| 2026, 4T | 20 % | 10 %, máximo 3.000 €, sobre todo el año |
| 2027 | 19 % si la cifra de negocios de 2025 fue menor de 250.000 € o no hubo actividad; si no, 20 % | 5 %, máximo 2.000 € |

Si la actividad empezó en 2025, para el límite de 250.000 € esa cifra se eleva al año.

Minoración (casilla 13): 100 € hasta 9.000 €; 75 € hasta 10.000 €; 50 € hasta 11.000 €; 25 € hasta
12.000 €; nada por encima.

De dónde sale cada cosa:

- 20 %, acumulación, retenciones y minoración: art. 110 del [Reglamento del IRPF](https://www.boe.es/buscar/act.php?id=BOE-A-2007-6820).
- 5 % y 2.000 €: art. 30.2.ª del mismo Reglamento. El 7 % fue solo de 2023 (disp. adicional 56.ª de la [Ley del IRPF](https://www.boe.es/buscar/act.php?id=BOE-A-2006-20764)).
- 10 % y 3.000 € en el 4T de 2026: disp. adicional 67.ª de la Ley, apartados 1 y 3, añadida por el [Real Decreto-ley 43/2026](https://www.boe.es/buscar/doc.php?id=BOE-A-2026-24701), art. 2.Dos.
- 19 % en 2027: art. 101.11.a) de la Ley, según el mismo decreto, art. 2.Uno.
- El decreto fue [convalidado](https://www.boe.es/buscar/doc.php?id=BOE-A-2026-27040) (BOE del 24-12-2026).

Las cifras están en [`es-modelo130.json`](../src/core/tax/config/es-modelo130.json).

## Cuándo no da una cifra

Enseña el motivo, no un cero, si:

- falta confirmar que están todos los movimientos de algún trimestre desde enero;
- queda algún movimiento por revisar;
- hay un «posible repetido» sin decidir: misma cuenta, divisa, fecha e importe que otro de otro extracto,
  y el saldo no demuestra que sea el mismo;
- no se sabe qué se presentó en los trimestres anteriores;
- falta un dato fiscal: modalidad, rendimiento del año anterior o, en 2027, cifra de negocios;
- hay un bien de inversión sin su amortización, también si es de otro año;
- pusiste amortización en un trimestre anterior y falta en este, o es menor;
- hay un movimiento con una fecha que no existe;
- el trimestre no ha terminado, o no hay reglas comprobadas de ese año.

## Lo que ya has presentado

Al elegir «Lo mismo que sale hoy aquí» y guardar, se guardan todas las casillas de ese momento. Los
trimestres siguientes restan esas, aunque después añadas o cambies movimientos. Si con los datos nuevos
saldría otra cosa, lo avisa: puede que tengas que corregir la declaración presentada.

Las versiones de prueba anteriores no guardaban las casillas. Al actualizar, TaxHound te pide que
vuelvas a indicar qué presentaste. Antes de cambiar nada deja una copia de tus datos en `copias/`.

## Qué no calcula

- **Si estás obligado a presentarlo.** Quedan fuera, por ejemplo, los profesionales con retención en al
  menos el 70 % de sus ingresos del año anterior. Desde 2027 hay otra excepción: cifra de negocios
  menor de 85.000 € y devolución de todos los pagos fraccionados (art. 109.2 del Reglamento).
- Criterio de devengo. Parte del banco, así que solo sirve con el criterio de **cobros y pagos**
  (art. 7.2 del Reglamento).
- Módulos (modelo 131) y actividades agrícolas, ganaderas, forestales o pesqueras.
- Ceuta, Melilla y La Palma. País Vasco y Navarra, que tienen normas propias.
- Deducción por vivienda (casilla 16), rendimientos irregulares y complementarias (casilla 18).
- La opción del tipo medio de gravamen de 2027.
- La amortización: la escribes tú.
- **El modelo 303.** El «IVA neto» es solo la resta de lo que has clasificado, y no
  sale mientras quede algo por revisar.

## Dos ejemplos inventados

Año 2025, simplificada, rendimiento del año anterior de 30.000 €. En cada trimestre se cobran 10.000 €
con retención del 15 %. Gastos: 2.000 € en el 1T y 1.000 € en el 2T.

| | 1T | 2T, acumulado |
|---|---|---|
| Ingresos | 10.000 | 20.000 |
| Gastos | 2.000 + 5 % de 8.000 = 2.400 | 3.000 + 5 % de 17.000 = 3.850 |
| Rendimiento | 7.600 | 16.150 |
| 20 % | 1.520 | 3.230 |
| Pagos anteriores | 0 | 20 |
| Retenciones | 1.500 | 3.000 |
| **Resultado** | **20** | **210** |

El resto de casos hechos a mano, con pérdidas incluidas, está en
[`tests/modelo130.test.ts`](../tests/modelo130.test.ts).
