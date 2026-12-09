/**
 * Los logs de peticiones no guardan datos personales que lleguen en la URL.
 * Ver urlParaLog en shared/utils/logger.ts.
 */
import logger from '../src/shared/utils/logger';

// Así llegó la confirmación de ePayco el 9 de diciembre de 2026 (datos inventados).
const CONFIRMACION =
  '/api/epayco/confirmacion?x_cust_id_cliente=1599036&x_ref_payco=398281393&x_id_invoice=QLMXGDKGV5FAFFD9' +
  '&x_amount=1000&x_cardnumber=555829%2A%2A%2A%2A%2A%2A%2A7968&x_response=Aceptada&x_cod_response=1' +
  '&x_customer_document=1234567890&x_customer_name=Ana&x_customer_email=ana%40correo.co' +
  '&x_customer_phone=3001234567&x_customer_address=Calle%201&x_customer_ip=190.1.2.3&x_test_request=FALSE' +
  '&x_signature=abc123';

describe('la URL que va al log', () => {
  it('la confirmación de ePayco sale sin los datos del cliente', () => {
    const url = logger.urlParaLog(CONFIRMACION);
    for (const dato of ['1234567890', 'Ana', 'ana%40correo', 'ana@correo', '3001234567', 'Calle', '190.1.2.3', '555829', '7968', 'abc123']) {
      expect(url).not.toContain(dato);
    }
    // Lo que sirve para seguir un pago, sí.
    expect(url).toContain('x_ref_payco=398281393');
    expect(url).toContain('x_id_invoice=QLMXGDKGV5FAFFD9');
    expect(url).toContain('x_response=Aceptada');
    expect(url).toContain('x_customer_document=…');
    expect(url.startsWith('/api/epayco/confirmacion?')).toBe(true);
  });

  it('una búsqueda de clientes no guarda el nombre ni el teléfono', () => {
    expect(logger.urlParaLog('/api/customers?search=Juan%20300123&page=2')).toBe('/api/customers?search=…&page=2');
  });

  it('sin consulta, la URL queda igual', () => {
    expect(logger.urlParaLog('/api/tenants/me/usage')).toBe('/api/tenants/me/usage');
  });
});
