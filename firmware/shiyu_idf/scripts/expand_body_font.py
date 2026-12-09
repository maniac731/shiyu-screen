#!/usr/bin/env python3
"""Regenerate the body font with all GB2312 Han characters, preserving existing symbols.
Usage: python3 scripts/expand_body_font.py FONT_OTF LV_FONT_CONV
Uses the existing Source Han Sans CN Regular family; source font stays outside Git.
"""
import pathlib,re,subprocess,sys
root=pathlib.Path(__file__).resolve().parents[1]
output=root/'main/fonts/shiyu_font_cjk_24.c'
s=output.read_text();previous=re.search(r'--symbols (.*?) --no-compress',s).group(1)
han=set()
for lead in range(0xb0,0xf8):
 for trail in range(0xa1,0xff):
  try:han.add(bytes([lead,trail]).decode('gb2312'))
  except UnicodeDecodeError:pass
symbols=''.join(sorted(han|set(previous)))
subprocess.run([sys.argv[2],'--size','24','--bpp','2','--format','lvgl','--font',sys.argv[1],'-r','0x20-0x7E','--symbols',symbols,'--no-compress','--no-prefilter','--no-kerning','--lv-include','lvgl.h','--lv-font-name','shiyu_font_cjk_24','-o',str(output)],check=True)
output.write_text(output.read_text().rstrip()+'\n')
print(f'GB2312 Han: {len(han)}; retained symbols: {len(symbols)}')
