/**
 * Prepara una foto para guardarla: la reduce a un tamaño razonable y la pasa
 * a JPEG en base64 (data URL).
 *
 * Por qué (12/12): una foto de teléfono, aun pesando bastante menos de los 2 MB
 * que permitía el formulario, en base64 pasaba el límite de lo que acepta el
 * servidor y la foto no se subía. Para una ficha basta con 800 px por lado,
 * que en JPEG queda en decenas de KB.
 */
const LADO_MAXIMO = 800
const CALIDAD_JPEG = 0.85

const leerComoDataUrl = (archivo: Blob) =>
  new Promise<string>((resolve, reject) => {
    const lector = new FileReader()
    lector.onload = () => resolve(lector.result as string)
    lector.onerror = () => reject(new Error('No se pudo leer la imagen'))
    lector.readAsDataURL(archivo)
  })

const cargarImagen = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const imagen = new Image()
    imagen.onload = () => resolve(imagen)
    imagen.onerror = () => reject(new Error('El archivo no es una imagen válida'))
    imagen.src = src
  })

export const prepararFoto = async (archivo: File): Promise<string> => {
  const original = await leerComoDataUrl(archivo)
  const imagen = await cargarImagen(original)

  const escala = Math.min(1, LADO_MAXIMO / Math.max(imagen.naturalWidth, imagen.naturalHeight))
  const ancho = Math.max(1, Math.round(imagen.naturalWidth * escala))
  const alto = Math.max(1, Math.round(imagen.naturalHeight * escala))

  const lienzo = document.createElement('canvas')
  lienzo.width = ancho
  lienzo.height = alto
  const ctx = lienzo.getContext('2d')
  if (!ctx) return original

  // Fondo blanco: un PNG con transparencia no queda negro al pasar a JPEG
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, ancho, alto)
  ctx.drawImage(imagen, 0, 0, ancho, alto)
  return lienzo.toDataURL('image/jpeg', CALIDAD_JPEG)
}
