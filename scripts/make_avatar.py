from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math
S=1024; im=Image.new("RGB",(S,S)); d=ImageDraw.Draw(im)
for y in range(S):
    k=y/S; d.line([(0,y),(S,y)],fill=(int(10+16*(1-k)),int(24+36*(1-k)),int(52+70*(1-k))))
# globe
cx,cy,R=512,540,330
g=Image.new("RGBA",(S,S),(0,0,0,0)); gd=ImageDraw.Draw(g)
gd.ellipse((cx-R,cy-R,cx+R,cy+R),outline=(120,170,255,140),width=10)
for k in (-2,-1,0,1,2):
    w=abs(R*math.cos(k*math.pi/6)) if k else 0
    if k==0: gd.line([(cx,cy-R),(cx,cy+R)],fill=(120,170,255,110),width=8)
    else: gd.ellipse((cx-R*abs(k)/2.6,cy-R,cx+R*abs(k)/2.6,cy+R),outline=(120,170,255,90),width=7)
for k in (-2,-1,0,1,2):
    y=cy+k*R/3; hw=math.sqrt(max(0,R*R-(y-cy)**2))
    gd.line([(cx-hw,y),(cx+hw,y)],fill=(120,170,255,90),width=7)
im.paste(g,(0,0),g)
# rising market line (gold) across the globe
pts=[(150,720),(280,675),(380,700),(480,585),(580,615),(690,490),(790,515),(880,380)]
d.line(pts,fill=(240,186,50),width=26,joint="curve")
ex,ey=pts[-1]; d.polygon([(ex+40,ey-40),(ex-34,ey-26),(ex+14,ey+30)],fill=(240,186,50))
for x,y in pts[1:-1]: d.ellipse((x-16,y-16,x+16,y+16),fill=(240,186,50))
f2=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",52)
d.text((512,140),"BUSINESS DESK",font=f2,fill=(255,255,255),anchor="mm")
im=im.resize((640,640),Image.LANCZOS)
im.save("assets/whatsapp-avatar.jpg",quality=92)
# circle preview (WhatsApp crops to a circle)
m=Image.new("L",(640,640),0); ImageDraw.Draw(m).ellipse((0,0,639,639),fill=255)
p=Image.new("RGB",(640,640),(255,255,255)); p.paste(im,(0,0),m); p.save("/tmp/avatar3-preview.png")
