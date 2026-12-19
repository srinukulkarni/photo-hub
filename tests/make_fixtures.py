"""Builds a small fake Google Takeout (folder + zip) used by tests/e2e.js.  Usage: python3 make_fixtures.py OUTDIR"""
import sys, os, json, random, zipfile, io
from PIL import Image, ImageDraw, ImageFilter
out = sys.argv[1]; random.seed(3)
def pic(seed, blur=0):
    r = random.Random(seed); im = Image.new("RGB", (320, 240), (r.randint(0,255),)*3)
    d = ImageDraw.Draw(im)
    for _ in range(40):
        x, y = r.randint(0,300), r.randint(0,220); d.rectangle([x,y,x+r.randint(5,60),y+r.randint(5,60)], fill=tuple(r.randint(0,255) for _ in range(3)))
    return im.filter(ImageFilter.GaussianBlur(blur)) if blur else im
def save(im, p, q=90):
    os.makedirs(os.path.dirname(p), exist_ok=True); im.save(p, quality=q)
def meta(p, ts):
    json.dump({"title": os.path.basename(p), "photoTakenTime": {"timestamp": str(ts)}}, open(p + ".json", "w"))
T = lambda y, m=6, d=15: int(__import__("datetime").datetime(y, m, d, 12).timestamp())
root = os.path.join(out, "alpha", "Takeout", "Google Photos")
a = pic(1); save(a, f"{root}/Goa Trip/a1.jpg"); meta(f"{root}/Goa Trip/a1.jpg", T(2019))
save(a, f"{root}/Photos from 2019/a1.jpg"); meta(f"{root}/Photos from 2019/a1.jpg", T(2019))        # album copy
save(pic(2), f"{root}/Diwali/b1.jpg"); meta(f"{root}/Diwali/b1.jpg", T(2021, 11, 4))
save(pic(3, 8), f"{root}/Diwali/blurry.jpg"); meta(f"{root}/Diwali/blurry.jpg", T(2021, 11, 5))   # blurry
save(pic(4), f"{root}/Diwali/nodate.jpg")                                                          # undated
# beta: exact duplicate of a1 + a re-encoded (similar) copy
root2 = os.path.join(out, "beta", "Takeout", "Google Photos")
save(a, f"{root2}/Goa/a1.jpg"); meta(f"{root2}/Goa/a1.jpg", T(2019))
save(a, f"{root2}/Goa/a1_small.jpg", 40); meta(f"{root2}/Goa/a1_small.jpg", T(2019))
save(pic(5), f"{root2}/Misc/c1.jpg"); meta(f"{root2}/Misc/c1.jpg", T(2015, 3, 2))
# zip of beta
with zipfile.ZipFile(os.path.join(out, "beta.zip"), "w", zipfile.ZIP_DEFLATED) as z:
    for dp, _, fs in os.walk(os.path.join(out, "beta")):
        for f in fs: z.write(os.path.join(dp, f), os.path.relpath(os.path.join(dp, f), os.path.join(out, "beta")))
