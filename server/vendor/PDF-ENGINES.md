# Motores de lectura y reconocimiento de PDF

- PDF.js, instalado en `pdfjs/`, conserva el texto y las líneas del PDF cuando están disponibles. Incluye la licencia y archivos auxiliares de la distribución.
- `pdfium/` contiene el módulo Node.js y WebAssembly de `@hyzyla/pdfium` 3.0.1. Incluye la licencia MIT y los avisos de terceros de esa publicación.
- `tesseract/` contiene la compilación LSTM de `tesseract.js-core` 6.0.0 (Apache-2.0). El modelo `spa.traineddata.gz` procede de `@tesseract.js-data/spa` 1.0.0, distribución `4.0.0_best_int` de los datos de idioma de Tesseract (Apache-2.0).

Todos los archivos se cargan localmente en el proceso de lectura.
