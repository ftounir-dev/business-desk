# Business Desk — WhatsApp profile picture (navy globe, Africa + Brazzaville, candles, rising market line, sun/moon orbit)
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math
S=1024; im=Image.new("RGB",(S,S)); d=ImageDraw.Draw(im)
for y in range(S):
    k=y/S; d.line([(0,y),(S,y)],fill=(int(10+16*(1-k)),int(24+36*(1-k)),int(52+70*(1-k))))
cx,cy,R=512,540,330
L=Image.new("RGBA",(S,S),(0,0,0,0)); g=ImageDraw.Draw(L)
# globe body + grid
g.ellipse((cx-R,cy-R,cx+R,cy+R),fill=(20,52,120,255))
for k in range(1,4):
    w=R*k/4; g.ellipse((cx-w,cy-R,cx+w,cy+R),outline=(110,160,255,80),width=6)
g.line([(cx,cy-R),(cx,cy+R)],fill=(110,160,255,80),width=6)
for k in (-2,-1,0,1,2):
    y=cy+k*R/3; hw=math.sqrt(max(0,R*R-(y-cy)**2)); g.line([(cx-hw,y),(cx+hw,y)],fill=(110,160,255,80),width=6)
# Africa, soft, with Brazzaville
AF=[(-17,21),(-16,26),(-13,28),(-9,32),(-6,35),(0,35.8),(10,37),(11,33),(20,32),(25,31.5),(32,31.3),(34,28),(37,22),(39,15),(43,12),(51,11.8),(48,5),(42,-1),(40,-5),(40,-11),(40.5,-15),(35,-22),(33,-26),(28,-33),(20,-34.8),(18,-32),(15,-27),(12,-18),(13,-12),(9,-1),(9,4),(5,5),(-2,4.8),(-8,4.5),(-13,8),(-15,11),(-17,14.7)]
P=lambda lon,lat:(cx+(lon-17)*R/47, cy-(lat-2)*R/47)
g.polygon([P(*p) for p in AF],fill=(70,130,230,150))
g.polygon([P(*p) for p in [(44,-25),(47.5,-24.5),(50.4,-15.5),(49.3,-12),(44,-17)]],fill=(70,130,230,150))
# clip to the globe
mask=Image.new("L",(S,S),0); ImageDraw.Draw(mask).ellipse((cx-R,cy-R,cx+R,cy+R),fill=255)
clip=Image.new("RGBA",(S,S),(0,0,0,0)); clip.paste(L,(0,0),mask)
im.paste(clip,(0,0),clip)
d=ImageDraw.Draw(im,"RGBA")
d.ellipse((cx-R,cy-R,cx+R,cy+R),outline=(130,180,255,200),width=8)
# candlesticks inside the lower globe
import random; random.seed(5)
x=cx-R+90; base=cy+R-120
for k in range(9):
    up=random.random()>0.35; h=random.randint(40,110); col=(46,204,113,230) if up else (231,76,60,230)
    top=base-h-k*12; d.line([(x,top-22),(x,top+h+22)],fill=col,width=4); d.rectangle((x-12,top,x+12,top+h),fill=col)
    x+=60
# glowing rising line
pts=[(150,720),(280,675),(380,700),(480,585),(580,615),(690,490),(790,515),(880,380)]
gl=Image.new("RGBA",(S,S),(0,0,0,0)); ImageDraw.Draw(gl).line(pts,fill=(240,186,50,180),width=48,joint="curve")
gl=gl.filter(ImageFilter.GaussianBlur(14)); im.paste(gl,(0,0),gl); d=ImageDraw.Draw(im,"RGBA")
d.line(pts,fill=(240,186,50,255),width=24,joint="curve")
for px_,py_ in pts[1:-1]: d.ellipse((px_-15,py_-15,px_+15,py_+15),fill=(255,255,255,255)); d.ellipse((px_-8,py_-8,px_+8,py_+8),fill=(240,186,50,255))
ex,ey=pts[-1]; d.polygon([(ex+42,ey-42),(ex-34,ey-26),(ex+14,ey+30)],fill=(240,186,50,255))
# Brazzaville pin
bx,by=P(15.3,-4.3); d.ellipse((bx-40,by-40,bx+40,by+40),outline=(230,40,60,160),width=6); d.ellipse((bx-18,by-18,bx+18,by+18),fill=(230,40,60,255))
# orbit with the sun (morning) and the moon (evening)
o=Image.new("RGBA",(S,S),(0,0,0,0)); od=ImageDraw.Draw(o)
od.ellipse((cx-R-70,cy-120,cx+R+70,cy+120),outline=(255,255,255,110),width=5)
o=o.rotate(-18,center=(cx,cy)); im.paste(o,(0,0),o); d=ImageDraw.Draw(im,"RGBA")
a=math.radians(200); sx,sy=cx+(R+70)*math.cos(a),cy+120*math.sin(a); r_=math.radians(18)
sx,sy=cx+(sx-cx)*math.cos(r_)-(sy-cy)*math.sin(r_), cy+(sx-cx)*math.sin(r_)+(sy-cy)*math.cos(r_)
for r,al in [(50,60),(36,255)]: d.ellipse((sx-r,sy-r,sx+r,sy+r),fill=(255,214,90,al))
a=math.radians(20); mx,my=cx+(R+70)*math.cos(a),cy+120*math.sin(a)
mx,my=cx+(mx-cx)*math.cos(r_)-(my-cy)*math.sin(r_), cy+(mx-cx)*math.sin(r_)+(my-cy)*math.cos(r_)
mk=Image.new("L",(S,S),0); md=ImageDraw.Draw(mk); md.ellipse((mx-34,my-34,mx+34,my+34),fill=255); md.ellipse((mx-14,my-44,mx+50,my+20),fill=0)
im.paste((240,240,255),(0,0),mk); d=ImageDraw.Draw(im,"RGBA")
# a few stars
for sx_,sy_ in [(150,260),(880,230),(830,840),(190,880),(930,600),(95,560)]: d.ellipse((sx_-4,sy_-4,sx_+4,sy_+4),fill=(255,255,255,200))
import os, sys
FONT = os.environ.get("AV_FONT", "Montserrat")
spec = {"Montserrat": ("Montserrat.ttf", 54, 800, 10), "Playfair": ("PlayfairDisplay.ttf", 62, 800, 4), "Bebas": ("BebasNeue.ttf", 92, None, 12), "Oswald": ("Oswald.ttf", 70, 600, 8)}[FONT]
f2 = ImageFont.truetype(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "fonts", spec[0]), spec[1])
if spec[2]:
    try: f2.set_variation_by_axes([spec[2]])
    except Exception: pass
txt = "BUSINESS DESK" if FONT != "Playfair" else "Business Desk"
tw = sum(f2.getlength(c) for c in txt) + spec[3] * (len(txt) - 1); x = 512 - tw / 2
for c in txt:                                    # letter-spaced title
    d.text((x, 140), c, font=f2, fill=(255, 255, 255), anchor="lm"); x += f2.getlength(c) + spec[3]
d.line([(512 - 70, 186), (512 + 70, 186)], fill=(240, 186, 50, 255), width=5)
im=im.resize((640,640),Image.LANCZOS); im.save("assets/whatsapp-avatar.jpg",quality=92)
m=Image.new("L",(640,640),0); ImageDraw.Draw(m).ellipse((0,0,639,639),fill=255)
p=Image.new("RGB",(640,640),(255,255,255)); p.paste(im,(0,0),m); p.save(os.environ.get("AV_PREVIEW","/tmp/avatar4-preview.png"))
