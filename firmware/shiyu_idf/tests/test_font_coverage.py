"""Check generated cmap coverage and render format, without device or font tooling."""
import pathlib,re,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
def coverage(path):
 text=path.read_text();points=set()
 lists={name:[int(x,0) for x in re.findall(r'0x[0-9a-f]+|\d+',values)] for name,values in re.findall(r'static const uint(?:8|16)_t ((?:unicode_list|glyph_id_ofs_list)_\d+)\[\].*?=\s*\{(.*?)\};',text,re.S)}
 maps=text.split('static const lv_font_fmt_txt_cmap_t cmaps[] =',1)[1].split('};',1)[0]
 for start,length,name,offsets in re.findall(r'\.range_start = (\d+), \.range_length = (\d+).*?\.unicode_list = (\w+), \.glyph_id_ofs_list = (\w+)',maps,re.S):
  start=int(start)
  indices=lists[name] if name!='NULL' else range(int(length)) if offsets=='NULL' else [i for i,n in enumerate(lists[offsets]) if i==0 or n!=0]
  points.update(start+n for n in indices)
 return text,points
class FontCoverage(unittest.TestCase):
 def test_body(self):
  text,points=coverage(ROOT/'main/fonts/shiyu_font_cjk_24.c')
  self.assertIn('.bpp = 2,',text);self.assertIn('.bitmap_format = 0,',text)
  required=set(range(32,127))|set(map(ord,'咖喱牛腩苹果炖猪排鳗鱼蒸山药'))
  for lead in range(0xb0,0xf8):
   for trail in range(0xa1,0xff):
    try:required.add(ord(bytes([lead,trail]).decode('gb2312')))
    except UnicodeDecodeError:pass
  self.assertFalse(required-points, ''.join(map(chr,sorted(required-points))))
 def test_static_titles(self):
  _,points=coverage(ROOT/'main/fonts/shiyu_font_28.c')
  for title in ['食愈','让家里安静一会儿','选择网络','连接网络','网络']:
   self.assertTrue(set(map(ord,title))<=points,title)
if __name__=='__main__':unittest.main()
