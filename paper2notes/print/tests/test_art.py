"""Exercise print capture with real WebGL and Canvas2D drawing buffers."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

from art import browser, capture


DRAWINGS = '''
<main>
  <figure id="gl1"><div class="visual"><canvas id="webgl" width="8" height="8"></canvas></div></figure>
  <figure id="gl2"><div class="visual"><canvas id="webgl2" width="8" height="8"></canvas></div></figure>
  <figure id="flat"><div class="visual"><canvas id="flat-map" width="8" height="8"></canvas></div></figure>
</main>
<script>
  const snapshot = HTMLCanvasElement.prototype.toDataURL;
  for (const type of ['webgl', 'webgl2']) {
    const canvas = document.getElementById(type);
    const premultipliedAlpha = type === 'webgl2';
    const gl = canvas.getContext(type, { premultipliedAlpha });
    // A failed snapshot must not discard a valid drawing buffer.
    canvas.toDataURL = (...args) => {
      const blank = document.createElement('canvas');
      blank.width = canvas.width;
      blank.height = canvas.height;
      return snapshot.apply(blank, args);
    };
    addEventListener('beforeprint', () => {
      gl.clearColor(0, 0, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 4, 8, 4);
      const alpha = 128 / 255;
      gl.clearColor(premultipliedAlpha ? alpha : 1, 0, 0, alpha);
      gl.clear(gl.COLOR_BUFFER_BIT);
    });
  }
  const ctx = document.getElementById('flat-map').getContext('2d');
  ctx.fillStyle = 'blue';
  ctx.fillRect(0, 0, 8, 8);
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 8, 4);
  ctx.fillStyle = '#ff000080';
  ctx.fillRect(0, 0, 8, 4);
</script>
'''


class CanvasCapture(unittest.TestCase):
    def test_webgl_pixels_do_not_depend_on_canvas_snapshot(self):
        with TemporaryDirectory() as folder, browser() as instance:
            root = Path(folder).resolve()
            (root / 'lesson.html').write_text(DRAWINGS, encoding='utf-8')
            images = [{'src': f'{figure}.png', 'figure': figure} for figure in ('gl1', 'gl2', 'flat')]
            capture(instance, root, 'lesson.html', images, root)
            for record in images:
                with self.subTest(figure=record['figure']), Image.open(root / record['src']) as image:
                    self.assertEqual(image.size, (20, 20))
                    self.assertEqual(image.getpixel((8, 8)), (255, 127, 127))
                    self.assertEqual(image.getpixel((8, 12)), (0, 0, 255))

    def test_blank_webgl_still_fails_with_figure_location(self):
        with TemporaryDirectory() as folder, browser() as instance:
            root = Path(folder).resolve()
            (root / 'blank.html').write_text('''
              <main><figure id="blank-art"><div class="visual"><canvas></canvas></div></figure></main>
              <script>document.querySelector('canvas').getContext('webgl2');</script>
            ''', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'blank.html#blank-art: Blank canvas: blank.png'):
                capture(instance, root, 'blank.html', [{'src': 'blank.png', 'figure': 'blank-art'}], root)
            self.assertFalse((root / 'blank.png').exists())
