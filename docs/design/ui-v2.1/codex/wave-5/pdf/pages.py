"""Tạo PDF thử 4 trang, không cần PDF thật."""
from pathlib import Path
import hashlib
path=Path('data/qa/ui21-w5p-arm/data/pages.pdf')
path.parent.mkdir(parents=True,exist_ok=True)
offsets=[]
with path.open('wb') as f:
 def put(s):
  f.write(s.encode('ascii'))
 def obj(text,content=None):
  offsets.append(f.tell())
  put(f'{len(offsets)} 0 obj\n<<{text}')
  if content is not None:
   put(f' /Length {len(content)} >>\nstream\n')
   f.write(content)
   put('\nendstream')
  else:put(' >>')
  put('\nendobj\n')
 put('%PDF-1.5\n')
 obj('/Type /Catalog /Pages 2 0 R')
 obj('/Type /Pages /Count 4 /Kids ['+' '.join(f'{4+3*i} 0 R' for i in range(4))+']')
 obj('/Type /Font /Subtype /Type1 /BaseFont /Helvetica')
 for i,original in enumerate([0,448,449,450]):
  obj(f'/Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 3 0 R >> /XObject << /Img {6+3*i} 0 R >> >> /Contents {5+3*i} 0 R')
  obj('',f'BT /F 18 Tf 20 750 Td (ASH QA - synthetic test page {original+1}) Tj ET q 550 0 0 515 30 140 cm /Img Do Q'.encode())
  obj('/Type /XObject /Subtype /Image /Width 600 /Height 560 /ColorSpace /DeviceRGB /BitsPerComponent 8',bytes([original%255,105,130,213,188,166])*168000)
 pos=f.tell()
 put(f'xref\n0 {len(offsets)+1}\n0000000000 65535 f \n')
 for n in offsets:put(f'{n:010} 00000 n \n')
 put(f'trailer\n<< /Size {len(offsets)+1} /Root 1 0 R >>\nstartxref\n{pos}\n%%EOF\n')
with path.open('rb') as f:print(path.stat().st_size,hashlib.file_digest(f,'sha256').hexdigest())
