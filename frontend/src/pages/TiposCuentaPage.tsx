import { useCallback, useEffect, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { PrintableListado } from '../components/print/PrintableListado';
import { Modal } from '../components/ui/Modal';
import { Edit2, Power, PowerOff, Save, X, Plus, Wallet, Loader2 } from 'lucide-react';
import * as ahorroService from '../services/ahorroService';
import type { TipoCuentaAhorro } from '../services/ahorroService';
import { getErrorMessage } from '../services/api';
import { usePermissions } from '../store/authStore';
import { formatearFechaCorta } from '../utils/formatters';

const NUEVO = { codigo: '', nombre: '', descripcion: '', moneda: 'bs' as 'bs' | 'usd' };

export const TiposCuentaPage = () => {
  const { hasPermission } = usePermissions();
  const puedeEditar = hasPermission('tipos_cuenta', 'update');
  const puedeDesactivar = hasPermission('tipos_cuenta', 'delete');
  const [modalNuevo, setModalNuevo] = useState(false);
  const [nuevo, setNuevo] = useState(NUEVO);
  const [errorNuevo, setErrorNuevo] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Toda impresion pasa por la vista previa (pedido de la cooperativa, 16/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  const [busqueda, setBusqueda] = useState('');
  const [editando, setEditando] = useState<number | null>(null);
  const [formData, setFormData] = useState<Partial<TipoCuentaAhorro>>({});
  const [tiposCuenta, setTiposCuenta] = useState<TipoCuentaAhorro[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargarTipos = useCallback(async () => {
    try {
      // Todos, también los inactivos, con cuántas cuentas tiene cada uno
      setTiposCuenta((await ahorroService.obtenerTodosTiposCuenta()).data);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al cargar tipos de cuenta');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void cargarTipos(), [cargarTipos]);

  const tiposCuentaFiltrados = tiposCuenta.filter((tipo) =>
    tipo.nombre.toLowerCase().includes(busqueda.toLowerCase()) ||
    tipo.codigo.toLowerCase().includes(busqueda.toLowerCase()) ||
    tipo.descripcion?.toLowerCase().includes(busqueda.toLowerCase())
  );

  const filtrosImpresion = [{ label: 'Búsqueda', value: busqueda || 'Sin búsqueda' }];

  const filasImpresion = tiposCuentaFiltrados.map((tipo) => [
    tipo.codigo,
    tipo.nombre,
    tipo.moneda === 'usd' ? 'Dólares' : 'Bolívares',
    tipo.descripcion || 'Sin descripción',
    String(tipo._count?.cuentas ?? 0),
    tipo.estado ? 'Activo' : 'Inactivo',
    tipo.created_at ? formatearFechaCorta(tipo.created_at) : '-',
  ]);

  const handleEditar = (tipo: TipoCuentaAhorro) => {
    setEditando(tipo.id);
    setFormData({
      nombre: tipo.nombre,
      descripcion: tipo.descripcion,
    });
  };

  const handleCancelar = () => {
    setEditando(null);
    setFormData({});
  };

  const handleGuardar = async (id: number) => {
    if (!formData.nombre?.trim()) {
      window.alert('Escriba el nombre');
      return;
    }
    try {
      await ahorroService.actualizarTipoCuenta(id, {
        nombre: formData.nombre.trim(),
        descripcion: formData.descripcion?.trim() || null,
      });
      handleCancelar();
      await cargarTipos();
    } catch (err) {
      window.alert(getErrorMessage(err) || 'No se pudo guardar');
    }
  };

  const cambiarEstado = async (tipo: TipoCuentaAhorro) => {
    if (!window.confirm(`¿${tipo.estado ? 'Desactivar' : 'Activar'} el tipo de cuenta "${tipo.nombre}"?`)) return;
    try {
      if (tipo.estado) await ahorroService.desactivarTipoCuenta(tipo.id);
      else await ahorroService.actualizarTipoCuenta(tipo.id, { estado: true });
      await cargarTipos();
    } catch (err) {
      window.alert(getErrorMessage(err) || 'No se pudo cambiar el estado');
    }
  };

  const guardarNuevo = async () => {
    setErrorNuevo(null);
    if (!nuevo.codigo.trim() || !nuevo.nombre.trim()) {
      setErrorNuevo('Escriba el código y el nombre');
      return;
    }
    setGuardando(true);
    try {
      await ahorroService.crearTipoCuenta({
        codigo: nuevo.codigo.trim(),
        nombre: nuevo.nombre.trim(),
        descripcion: nuevo.descripcion.trim() || null,
        moneda: nuevo.moneda,
      });
      setModalNuevo(false);
      await cargarTipos();
    } catch (err) {
      setErrorNuevo(getErrorMessage(err) || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  const handleInputChange = (field: keyof TipoCuentaAhorro, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center h-64">
        <div className="flex items-center gap-2 text-gray-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>Cargando tipos de cuenta...</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-700">
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Tipos de Cuenta de Ahorro</h1>
          <p className="text-sm text-gray-500 mt-1">
            Gestión de tipos de cuenta y productos de ahorro
          </p>
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => setVistaPrevia(true)} className="flex items-center gap-2">
            <Wallet className="w-4 h-4" />
            Imprimir listado
          </Button>
          {hasPermission('tipos_cuenta', 'create') && (
            <Button
              onClick={() => {
                setNuevo(NUEVO);
                setErrorNuevo(null);
                setModalNuevo(true);
              }}
              className="flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              Nuevo Tipo de Cuenta
            </Button>
          )}
        </div>
      </div>

      <PrintableListado

        vistaPrevia={vistaPrevia}

        onCerrarVistaPrevia={() => setVistaPrevia(false)}
        titulo="Tipos de Cuenta de Ahorro"
        subtitulo="Listado generado con los filtros actuales"
        filtros={filtrosImpresion}
        columnas={['Código', 'Nombre', 'Moneda', 'Descripción', 'Cuentas activas', 'Estado', 'Registrado']}
        filas={filasImpresion}
      />

      {/* Búsqueda */}
      <Card className="p-4">
        <Input
          type="text"
          placeholder="Buscar por código, nombre o descripción..."
          value={busqueda}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setBusqueda(e.target.value)}
          className="w-full"
        />
      </Card>

      {/* Tabla de Tipos de Cuenta */}
      <Card>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Código
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Nombre
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Moneda
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Descripción
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Cuentas Activas
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Estado
                </th>
                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Registrado
                </th>
                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                  Acciones
                </th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {tiposCuentaFiltrados.map((tipo) => (
                <tr key={tipo.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-gray-400" />
                      <span className="text-sm font-mono text-gray-900 font-medium">{tipo.codigo}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    {editando === tipo.id ? (
                      <Input
                        type="text"
                        value={formData.nombre || ''}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          handleInputChange('nombre', e.target.value)
                        }
                        className="w-full max-w-xs"
                      />
                    ) : (
                      <span className="text-sm text-gray-900 font-medium">{tipo.nombre}</span>
                    )}
                  </td>
                  {/* En que moneda se lleva el ahorro. La cuenta a la vista es un
                      producto en bolivares; solo divisas se lleva en dolares. */}
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        tipo.moneda === 'usd'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {tipo.moneda === 'usd' ? 'Dólares' : 'Bolívares'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    {editando === tipo.id ? (
                      <Input
                        type="text"
                        value={formData.descripcion || ''}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          handleInputChange('descripcion', e.target.value)
                        }
                        className="w-full"
                      />
                    ) : (
                      <span className="text-sm text-gray-600">
                        {tipo.descripcion || <span className="text-gray-400 italic">Sin descripción</span>}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className="text-sm font-medium text-gray-900">
                      {tipo._count?.cuentas.toLocaleString('es-VE') || 0}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        tipo.estado
                          ? 'bg-green-100 text-green-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {tipo.estado ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                    {tipo.created_at ? formatearFechaCorta(tipo.created_at) : '-'}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    {editando === tipo.id ? (
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          onClick={() => void handleGuardar(tipo.id)}
                          size="sm"
                          className="flex items-center gap-1"
                        >
                          <Save className="w-3 h-3" />
                          Guardar
                        </Button>
                        <Button
                          onClick={handleCancelar}
                          variant="secondary"
                          size="sm"
                          className="flex items-center gap-1"
                        >
                          <X className="w-3 h-3" />
                          Cancelar
                        </Button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-2">
                        {puedeEditar && (
                          <button
                            onClick={() => handleEditar(tipo)}
                            className="text-blue-600 hover:text-blue-900 transition-colors"
                            title="Editar"
                            aria-label={`Editar ${tipo.nombre}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {(tipo.estado ? puedeDesactivar : puedeEditar) && (
                          <button
                            onClick={() => void cambiarEstado(tipo)}
                            className={`transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                              tipo.estado ? 'text-red-600 hover:text-red-900' : 'text-green-600 hover:text-green-900'
                            }`}
                            title={
                              !tipo.estado
                                ? 'Activar'
                                : (tipo._count?.cuentas ?? 0) > 0
                                  ? 'Tiene cuentas asociadas'
                                  : 'Desactivar'
                            }
                            aria-label={`${tipo.estado ? 'Desactivar' : 'Activar'} ${tipo.nombre}`}
                            disabled={tipo.estado && (tipo._count?.cuentas ?? 0) > 0}
                          >
                            {tipo.estado ? <PowerOff className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {tiposCuentaFiltrados.length === 0 && (
          <div className="text-center py-12">
            <Wallet className="w-12 h-12 text-gray-300 mx-auto mb-4" />
            <p className="text-gray-500">No se encontraron tipos de cuenta</p>
          </div>
        )}
      </Card>

      {/* Footer Stats */}
      <Card className="p-4">
        <div className="flex items-center justify-between text-sm text-gray-600">
          <div>
            Total: <span className="font-medium text-gray-900">{tiposCuenta.length}</span> tipos de cuenta
          </div>
          <div>
            Activos: <span className="font-medium text-green-600">{tiposCuenta.filter((t) => t.estado).length}</span>
          </div>
          <div>
            Inactivos: <span className="font-medium text-red-600">{tiposCuenta.filter((t) => !t.estado).length}</span>
          </div>
          <div>
            Total Cuentas: <span className="font-medium text-blue-600">
              {tiposCuenta.reduce((acc, t) => acc + (t._count?.cuentas || 0), 0).toLocaleString('es-VE')}
            </span>
          </div>
        </div>
      </Card>

      <Modal
        open={modalNuevo}
        onClose={() => setModalNuevo(false)}
        title="Nuevo tipo de cuenta"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalNuevo(false)} disabled={guardando}>
              Cancelar
            </Button>
            <Button onClick={() => void guardarNuevo()} disabled={guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {errorNuevo && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorNuevo}</p>}
          <Input label="Código" maxLength={10} value={nuevo.codigo} onChange={(e) => setNuevo({ ...nuevo, codigo: e.target.value })} />
          <Input label="Nombre" maxLength={100} value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
          <Input label="Descripción" value={nuevo.descripcion} onChange={(e) => setNuevo({ ...nuevo, descripcion: e.target.value })} />
          <label className="block text-sm font-medium text-gray-700">
            Moneda (no se puede cambiar después)
            <select
              value={nuevo.moneda}
              onChange={(e) => setNuevo({ ...nuevo, moneda: e.target.value as 'bs' | 'usd' })}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="bs">Bolívares</option>
              <option value="usd">Dólares</option>
            </select>
          </label>
        </div>
      </Modal>
    </div>
  );
};
