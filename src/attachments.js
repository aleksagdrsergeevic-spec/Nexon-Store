// Вложения: чтение файлов и изображений, ограничения форматов и размеров.
// Изображения уходят в API как image_url (data URL), текстовые файлы —
// вставкой в текст сообщения. Всё остальное честно отклоняется.

const IMAGE_MAX = 4.5 * 1024 * 1024;
const TEXT_MAX = 160 * 1024;
const MAX_FILES = 4;

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const TEXT_EXT = [
  'txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss',
  'html', 'htm', 'xml', 'svg', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'env', 'py', 'rb',
  'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash',
  'sql', 'csv', 'tsv', 'log', 'gitignore', 'dockerfile', 'lock',
];

const TEXT_TYPES = [
  'text/plain', 'text/markdown', 'application/json', 'application/xml',
  'text/xml', 'text/csv', 'text/html', 'text/css', 'application/javascript',
  'text/javascript', 'application/x-yaml', 'text/yaml',
];

let counter = 0;

function extension(name) {
  const parts = String(name || '').toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function isImageFile(file) {
  return IMAGE_TYPES.includes(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name || '');
}

export function isTextFile(file) {
  if (TEXT_TYPES.includes(file.type)) return true;
  if (file.type && file.type.startsWith('text/')) return true;
  return TEXT_EXT.includes(extension(file.name));
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsDataURL(file);
  });
}

function readAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Не удалось прочитать файл'));
    reader.readAsText(file);
  });
}

/**
 * Приводит FileList к списку вложений. Возвращает { items, errors }.
 */
export async function readFiles(fileList, existing = []) {
  const files = Array.from(fileList || []);
  const items = [];
  const errors = [];
  let count = existing.length;

  for (const file of files) {
    if (count >= MAX_FILES) {
      errors.push('Можно приложить не больше ' + MAX_FILES + ' файлов');
      break;
    }

    if (isImageFile(file)) {
      if (file.size > IMAGE_MAX) {
        errors.push('«' + file.name + '» больше 4,5 МБ — сожмите изображение');
        continue;
      }
      try {
        const dataUrl = await readAsDataUrl(file);
        items.push({
          id: 'att-' + (counter += 1),
          kind: 'image',
          name: file.name || 'изображение',
          size: file.size,
          mime: file.type || 'image/png',
          dataUrl,
        });
        count += 1;
      } catch (err) {
        errors.push(err.message);
      }
      continue;
    }

    if (isTextFile(file)) {
      if (file.size > TEXT_MAX) {
        errors.push('«' + file.name + '» больше 160 КБ — пришлите фрагмент');
        continue;
      }
      try {
        const text = await readAsText(file);
        items.push({
          id: 'att-' + (counter += 1),
          kind: 'text',
          name: file.name || 'файл',
          size: file.size,
          mime: file.type || 'text/plain',
          text: text.slice(0, TEXT_MAX),
        });
        count += 1;
      } catch (err) {
        errors.push(err.message);
      }
      continue;
    }

    errors.push('«' + (file.name || 'файл') + '»: такой формат модель не принимает. ' +
      'Поддерживаются изображения (PNG, JPEG, WebP, GIF) и текстовые файлы.');
  }

  return { items, errors };
}

export function describeAttachment(att) {
  return att.kind === 'image' ? 'изображение' : 'текст';
}
