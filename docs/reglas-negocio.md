# Reglas de negocio — Effi contraentrega

Única definición de las métricas. El código vive en `packages/core` y cada regla tiene su test en `packages/core/test`. **Si una regla cambia, se cambia aquí y en su test, en el mismo PR.**

## 1. Estados unificados de guía (`estados.ts`)
| Estado Effi (texto) | Estado unificado |
|---|---|
| Entregada a destino | ENTREGADO |
| En transito, En reparto, Recolectado | EN_TRANSITO |
| Devolución a origen | DEVOLUCION |
| Novedad | NOVEDAD |
| Generada, Pendiente | PENDIENTE |
| Disponible para retiro en oficina | EN_OFICINA |
| Indemnización | INDEMNIZACION |
| Cancelada, Rechazada, Cancelada por transportadora | EXCLUIDA (fuera de todo cálculo) |

- **Cerradas:** ENTREGADO y DEVOLUCION. **Abiertas:** EN_TRANSITO, NOVEDAD, PENDIENTE y EN_OFICINA.
- **El wallet manda:** si existe un movimiento "Recaudo de venta" para la guía, cuenta como ENTREGADO aunque su estado nominal diga otra cosa.
- Un texto que no se reconoce devuelve `null`: se muestra como "sin clasificar" y no se adivina.

## 2. Métricas de guías (`guias.ts`)
- **Efectividad** = entregadas / (entregadas + devueltas). Solo guías cerradas; INDEMNIZACION no entra.
- **% devolución por transportadora** = devueltas / total de guías vigentes de esa transportadora.
- **Promedio por guía** = Σ valor de recaudo / número de guías contraentrega.
- **Recaudo potencial** = Σ recaudo de las guías contraentrega. **Recaudo efectivo** = Σ recaudo de las ENTREGADO.
- **Guía estancada:** abierta y sin cambio de estado en más de N días (5 por defecto).
- **Entrega en oficina:** la dirección coincide con `/oficina|inter\s*rapid|interrapid|recoge|punto de/i`.
- **Nombres de transportadora:** INTERRAPIDISIMO → INTER RAPIDÍSIMO; ENVIA → ENVÍA COLVANES.

## 3. Novedades (`novedades.ts`)
- Una guía puede tener varias novedades; los conteos son por guía única.
- **Recuperada:** guía con novedad que termina ENTREGADO. **% recuperación** = recuperadas / guías con novedad.
- **Devuelta por novedad:** estado de la novedad `/cerrado|devoluci|incidencia/`.

## 4. Dinero (`wallet.ts`)
| Movimiento | Línea | Tratamiento |
|---|---|---|
| Recaudo de venta | INGRESO | PyG |
| Entrada por garantía / indemnización | INGRESO | PyG |
| Compra de mercancía (dropshipping a proveedor) | COSTO_MERCANCIA | PyG |
| Flete crédito con recaudo | FLETE_CON_RECAUDO | PyG |
| Flete crédito devolución | FLETE_DEVOLUCION | PyG (valor real del wallet) |
| Flete sin recaudo | FLETE_SIN_RECAUDO | PyG |
| Servicio de Fulfillment | FULFILLMENT | PyG |
| 4xmil, comisión por retiro, cruce de factura | OTROS | PyG |
| Débito revertido / Crédito revertido | REVERSION | PyG |
| Retiro de dinero, transferencias entre wallets, recargas | CAJA | **Fuera del PyG** |

- **Guías sin liquidar:** ENTREGADO sin "Recaudo de venta" acreditado. Hay que reclamarlas.
- **Días entrega → pago** = fecha del "Recaudo de venta" − fecha de ENTREGADO.
- **Costo de mercancía = 0** en devoluciones. **Ganancia por guía** = venta − costo − flete − otros (solo ENTREGADO).
- **Devoluciones proyectadas:** las abiertas se proyectan como devolución con el flete de devolución promedio real del país.
- **Montos:** la API devuelve `valor` en la moneda de la cuenta, con signo (créditos +, débitos −). No se divide entre 100.

## 5. Semáforos por país (`paises.ts`)
| País | Moneda | Verde | Amarillo | Rojo |
|---|---|---|---|---|
| Colombia | COP (0 dec) | ≤25 % | ≤32 % | >32 % |
| Ecuador | USD (2 dec) | ≤25 % | ≤35 % | >35 % |
| Guatemala | GTQ (0 dec) | ≤22 % | ≤30 % | >30 % |
| Costa Rica | CRC | ≤25 % | ≤35 % | >35 % |
| Honduras | HNL | ≤25 % | ≤35 % | >35 % |

Países sin datos reales (Costa Rica, Honduras, cualquiera nuevo) usan los umbrales de Ecuador. **Efectividad por ciudad:** verde ≥70 %, amarillo ≥50 %, rojo por debajo.

## 6. Proveeduría
- El **cliente** de una proveeduría es el distribuidor o dropshipper que despacha sus productos (`empresa_distribuidor` en guías y remisiones; `dropshipping_proveedor=1` las aísla).
- **Rankings:** clientes por guías, venta y efectividad; productos por unidades y venta; % de devolución por cliente y por producto.
- **Fulfillment:** quién lo paga se decide por la dirección del remitente, no por el nombre del proveedor.
- Una organización puede ser tienda y proveeduría a la vez: el tablero muestra cada rol por separado y un consolidado.

## 7. Corte de guías de Colombia (`direcciones.ts`, función `guias-corte`)

Fase 1, en simulación: no se crea nada en Effi. Se revisan las remisiones vigentes sin guía de los últimos 30 días.

- **Se retiene** (con el motivo exacto): "SIN RECAUDO" con saldo por cobrar; ciudad no reconocida; dirección que no
  pasa el validador; mismo teléfono en dos remisiones pendientes (posible repetido).
- **Dirección** (primera regla que aplica): vereda o corregimiento → no; recoger en oficina → válida sin placa y va solo
  con esa transportadora ("cerca de la oficina" es referencia; "oficina 301" es una unidad); centro comercial + local;
  vía + placa completa (vía, cruce y número) + barrio, referencia o unidad; edificio o conjunto exige apto, casa,
  interior o local; manzana + casa o lote + barrio. Máximo 80 caracteres: se compacta la placa, se abrevia y se
  conserva, en orden, nomenclatura, unidad, barrio y referencia. Si la unidad no cabe, no sale.
- **Transportadora**: la que pidió el cliente (oficina o nombrada; Interrapidísimo gana si nombra dos) manda sobre todo;
  luego ciudades fijas, Bogotá y Cundinamarca → Coordinadora; el resto → Envía.
- Tope de 150 guías por corte; lo demás pasa al siguiente.

## 8. Control Financiero (`fin_*`, solo Colombia)
- **Digitado o cargado por archivo:** venta bruta y pedidos del día. Un día vacío es "sin cargar", no cero. La pauta sale de Publicidad (`app_publicidad_diaria`); si se escribe una a mano en el control diario, esa manda.
- **De Effi:** las guías cuentan en el día local en que se **crearon**, con su estado actual, para que venta bruta, despachada y entregada hablen de los mismos pedidos. El recaudo cuenta en el día en que entró al wallet.
- **Despachado** = guías vigentes sin canceladas. **En proceso** = generadas + en tránsito + en oficina + con novedad.
- **Semáforo de entrega** sobre guías cerradas (entregadas + devueltas); la tasa sobre lo despachado se muestra al lado.
- **Margen bruto** = precio − costo − empaque − flete.
- **CPA de equilibrio** (por pedido despachado) = (1 − % devolución) × (precio − costo) − empaque − flete − % devolución × flete de devolución.
- **CPA objetivo** = CPA de equilibrio − (1 − % devolución) × precio × (gastos fijos ÷ venta entregada meta + % margen neto meta).
- Metas, umbrales, gastos y costos viven en la base y se editan en el panel; nunca en el código.
- **Costo de una guía:** su contenido (`2 * ARTICULO. `) se busca en el costeo vigente en su mes, primero con la cantidad (combo con costo propio) y luego por unidad. Los nombres se comparan sin mayúsculas, tildes ni espacios. Si el contenido no alcanza (texto genérico o a mano), se usan los artículos y cantidades de la remisión de venta de la guía; un artículo se reconoce por el nombre de la remisión o por su código, con el nombre que Effi escribe en las demás guías. Si aun así falta el costo de un artículo, la guía queda "sin costo" y la utilidad se marca incompleta.
- **Utilidad confirmada** = venta entregada − mercancía entregada − empaque − cargos del wallet de las guías cerradas − toda la pauta del mes − gastos fijos del mes. Una devolución no gasta mercancía. Si el wallet aún no cobra una guía cerrada, se usa el cargo promedio de las de su tipo en 60 días.
- **Utilidad estimada** = además, lo que sigue en proceso entregado a la tasa de las guías cerradas de los últimos 60 días.
- **Por cobrar:** guías contraentrega de los últimos 90 días sin recaudo en el wallet: las entregadas completas y las que siguen en proceso a la tasa de entrega de 60 días, menos los fletes que aún no se han cobrado. Se esperan a los días que tarda normalmente un pago desde que se crea la guía (mediana).
- **Reserva de caja** = saldo digitado en bancos y caja ÷ gastos fijos del mes. El wallet se muestra aparte y no cuenta en la reserva.
- **Carga por archivo** (`venta_bruta_diaria`): una fila por día. Actualiza venta bruta, pedidos y notas; nunca la pauta. Si el archivo trae `pedidos_shopify`, `venta_shopify_cop`, `pedidos_whatsapp_otros` y `venta_whatsapp_otros_cop`, también se guardan. Esas columnas son opcionales: un archivo sin ellas sigue cargando. Una celda vacía conserva lo guardado y, si un dato está mal, no se carga nada.
- **KPIs del Resumen Gerencial** (`kpis-mes.ts`): cada tarjeta compara el acumulado al corte con la meta de **Proyección del mes**. Si faltan días, se suma lo cargado y se avisa; **Sin datos** solo cuando no hay ninguna cifra usable. Si la meta del mes aún no está cargada, se muestra el acumulado y **Meta sin cargar**, sin semáforo. El semáforo usa el umbral editable de *cumplimiento* (Ajustes).
  - Venta bruta: acumulado vs meta prorrateada. Promedio diario = acumulado ÷ días cargados. Ritmo diario = lo que falta ÷ días que quedan.
  - Pauta: % = pauta ÷ venta bruta (días con ambos datos) y $ acumulados, vs `% pauta` de la meta.
  - Ticket promedio: venta bruta ÷ pedidos brutos, vs `meta_ticket_promedio`. Shopify = venta Shopify ÷ pedidos Shopify; WhatsApp/otros igual, si esas columnas están guardadas.
  - CPA de pauta: pauta ÷ pedidos brutos. CPA máximo = ticket meta × % despacho meta × % entrega meta × % margen bruto meta.
  - Despacho: misma tasa que el resumen (`tasaDespacho`). Pendiente de despacho = venta bruta − venta despachada.
  - Entrega y devolución: tasas sobre guías cerradas. En tránsito = $ de guías `EN_TRANSITO` del mes.
  - Margen bruto: el confirmado de `utilidadMes` sobre lo entregado, vs `% margen bruto` meta.
  - Utilidad estimada: margen estimado − pauta − gastos fijos × días transcurridos ÷ días del mes. Meta a la fecha = utilidad proyectada prorrateada. Equilibrio del mes = gastos fijos ÷ (% despacho × % entrega × % margen bruto − % pauta); si el denominador no es positivo, no hay equilibrio. Equilibrio a la fecha = equilibrio del mes × días transcurridos ÷ días del mes.
  - Guías canceladas o anuladas: conteo y $ de guías Effi canceladas o anuladas. Meta = `% cancelaciones máximo` de la proyección, sobre la venta bruta.
