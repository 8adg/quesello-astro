import { stamparSupabase } from './stamparSupabase.js';

export function isQrStampText(text) {
  if (!text || typeof text !== 'string') return false;
  return /sello\s*qr|qr\s*3\s*[x×]\s*3|stamp\.ar/i.test(text);
}

export async function listStamparStamps() {
  const { data, error } = await stamparSupabase
    .from('stamps')
    .select('*')
    .order('token', { ascending: true });

  if (error) {
    throw new Error(error.message);
  }
  return data || [];
}

export async function assignNextVirginTokenToOrder({
  orderRef,
  customerName = '',
}) {
  const cleanRef = String(orderRef || '').trim();
  if (!cleanRef) {
    throw new Error('Falta el número o referencia de presupuesto.');
  }

  // Verificar si este presupuesto ya tiene un token asignado
  const { data: existingAssigned, error: existingError } = await stamparSupabase
    .from('stamps')
    .select('*')
    .eq('order_ref', cleanRef)
    .limit(1)
    .maybeSingle();

  if (existingError) {
    throw new Error(
      `No se pudo verificar asignación existente (¿existen las columnas order_ref y customer_name en stamps?): ${existingError.message}`
    );
  }
  if (existingAssigned) {
    return { stamp: existingAssigned, alreadyAssigned: true };
  }

  // Buscar el siguiente token VIRGEN libre (sin order_ref)
  const { data: nextVirgin, error: virginError } = await stamparSupabase
    .from('stamps')
    .select('*')
    .eq('status', 'unclaimed')
    .is('order_ref', null)
    .order('token', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (virginError) {
    throw new Error(`Error al buscar token virgen libre: ${virginError.message}`);
  }
  if (!nextVirgin) {
    throw new Error(
      'No hay tokens vírgenes libres disponibles. Generá un nuevo lote en Sellos QR.'
    );
  }

  const adminSecret = String(import.meta.env.PUBLIC_STAMPAR_ADMIN_SECRET || '').trim();
  const cleanCustomer = String(customerName || '').trim() || null;

  if (adminSecret) {
    const { data: rpcData, error: rpcError } = await stamparSupabase.rpc('assign_stamp_to_order', {
      admin_secret: adminSecret,
      p_token: nextVirgin.token,
      p_order_ref: cleanRef,
      p_customer_name: cleanCustomer,
    });

    if (!rpcError && rpcData) {
      return { stamp: Array.isArray(rpcData) ? rpcData[0] : rpcData, alreadyAssigned: false };
    }

    const isMissingRpc =
      rpcError?.code === 'PGRST202' ||
      rpcError?.code === '42883' ||
      /could not find the function/i.test(String(rpcError?.message || ''));

    if (rpcError && !isMissingRpc) {
      throw rpcError;
    }
  }

  const { data: updated, error: updateError } = await stamparSupabase
    .from('stamps')
    .update({
      order_ref: cleanRef,
      customer_name: cleanCustomer,
    })
    .eq('token', nextVirgin.token)
    .is('order_ref', null)
    .select()
    .single();

  if (updateError) {
    throw new Error(`Error al asignar token #${nextVirgin.token}: ${updateError.message}`);
  }

  return { stamp: updated, alreadyAssigned: false };
}

export async function releaseStampOrderAssignment(token) {
  const cleanToken = String(token || '').trim().toUpperCase();
  if (!cleanToken) return null;

  const adminSecret = String(import.meta.env.PUBLIC_STAMPAR_ADMIN_SECRET || '').trim();
  if (adminSecret) {
    const { data: rpcData, error: rpcError } = await stamparSupabase.rpc('release_stamp_order', {
      admin_secret: adminSecret,
      p_token: cleanToken,
    });

    if (!rpcError) {
      return Array.isArray(rpcData) ? rpcData[0] || null : rpcData;
    }

    const isMissingRpc =
      rpcError?.code === 'PGRST202' ||
      rpcError?.code === '42883' ||
      /could not find the function/i.test(String(rpcError?.message || ''));

    if (!isMissingRpc) {
      throw rpcError;
    }
  }

  const { data, error } = await stamparSupabase
    .from('stamps')
    .update({
      order_ref: null,
      customer_name: null,
    })
    .eq('token', cleanToken)
    .eq('status', 'unclaimed')
    .select()
    .single();

  if (error) {
    throw new Error(`Error al liberar token #${cleanToken}: ${error.message}`);
  }
  return data;
}

function requireAdminSecret() {
  const adminSecret = String(import.meta.env.PUBLIC_STAMPAR_ADMIN_SECRET || '').trim();
  if (!adminSecret) {
    throw new Error('Falta configurar PUBLIC_STAMPAR_ADMIN_SECRET en .env.');
  }
  return adminSecret;
}

export async function adminReassignStamp(token, profileId) {
  const cleanToken = String(token || '').trim().toUpperCase();
  if (!cleanToken) throw new Error('Token inválido.');
  if (!profileId) throw new Error('Seleccioná un perfil destino.');

  const adminSecret = requireAdminSecret();
  const { data, error } = await stamparSupabase.rpc('admin_reassign_stamp', {
    admin_secret: adminSecret,
    p_token: cleanToken,
    p_profile_id: profileId,
  });

  if (error) {
    throw new Error(`Error al reasignar #${cleanToken}: ${error.message}`);
  }
  return Array.isArray(data) ? data[0] || null : data;
}

export async function adminUnlinkStamp(token) {
  const cleanToken = String(token || '').trim().toUpperCase();
  if (!cleanToken) throw new Error('Token inválido.');

  const adminSecret = requireAdminSecret();
  const { data, error } = await stamparSupabase.rpc('admin_unlink_stamp', {
    admin_secret: adminSecret,
    p_token: cleanToken,
  });

  if (error) {
    throw new Error(`Error al desvincular #${cleanToken}: ${error.message}`);
  }
  return Array.isArray(data) ? data[0] || null : data;
}

export async function adminDeleteStamp(token) {
  const cleanToken = String(token || '').trim().toUpperCase();
  if (!cleanToken) throw new Error('Token inválido.');

  const adminSecret = requireAdminSecret();
  const { error } = await stamparSupabase.rpc('admin_delete_stamp', {
    admin_secret: adminSecret,
    p_token: cleanToken,
  });

  if (error) {
    throw new Error(`Error al eliminar #${cleanToken}: ${error.message}`);
  }
  return true;
}
