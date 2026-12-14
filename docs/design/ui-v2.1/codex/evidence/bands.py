"""Đo dải màu dọc trên PNG gốc bằng Pillow. Không sửa ảnh."""
from pathlib import Path
from PIL import Image
from itertools import groupby

audit = Path(__file__).resolve().parents[4]/'review'/'ui-ux-audit'
for screen, x in [('workbench-question',0),('workbench-answered-fsrs',0),('flashcards',46)]:
    with Image.open(audit/('and-emu-'+screen+'.png')) as img:
        assert img.size == (1080,2400)
        y=0
        for color,rows in groupby(img.getpixel((x,i)) for i in range(img.height)):
            end=y+sum(1 for _ in rows)
            if end-y>=100:
                print(screen,x,y,end,bytes(color[:3]).hex())
            y=end
