from PIL import Image, ImageDraw, ImageFilter, ImageFont
import math, random
S=1200; random.seed(3)
# day-to-night diagonal sky
im=Image.new("RGB",(S,S)); px=im.load()
day=(255,176,72); dusk=(214,64,92); night=(14,26,64)
for y in range(S):
    for x in range(0,S,2):
        k=(x*0.55+y*0.45)/S
        c=[int(day[i]*(1-k*2)+dusk[i]*(k*2)) for i in range(3)] if k<0.5 else [int(dusk[i]*(2-k*2)+night[i]*(k*2-1)) for i in range(3)]
        px[x,y]=tuple(c); 
        if x+1<S: px[x+1,y]=tuple(c)
d=ImageDraw.Draw(im,"RGBA")
# stars on the night side
for _ in range(90):
    x,y=random.randint(0,S),random.randint(0,S)
    if (x*0.55+y*0.45)/S>0.62: r=random.choice([2,2,3,4]); d.ellipse((x-r,y-r,x+r,y+r),fill=(255,255,255,random.randint(120,230)))
# sun (top-left) and moon (bottom-right)
for r,a in [(170,40),(135,70),(100,255)]: d.ellipse((250-r,250-r,250+r,250+r),fill=(255,236,160,a))
mk=Image.new("L",(S,S),0); md=ImageDraw.Draw(mk); md.ellipse((960-80,960-80,960+80,960+80),fill=255); md.ellipse((960-45,960-100,960+115,960+60),fill=0)
im.paste((244,244,255),(0,0),mk); d=ImageDraw.Draw(im,"RGBA")
# globe
cx,cy,R=600,600,370
glow=Image.new("RGBA",(S,S),(0,0,0,0)); ImageDraw.Draw(glow).ellipse((cx-R-40,cy-R-40,cx+R+40,cy+R+40),fill=(255,255,255,70))
im.paste(glow.filter(ImageFilter.GaussianBlur(40)),(0,0),glow.filter(ImageFilter.GaussianBlur(40)))
d=ImageDraw.Draw(im,"RGBA")
d.ellipse((cx-R,cy-R,cx+R,cy+R),fill=(12,40,96,255))
for k in range(1,4):
    w=R*k/4; d.ellipse((cx-w,cy-R,cx+w,cy+R),outline=(90,150,240,90),width=5)
for k in (-2,-1,0,1,2):
    y=cy+k*R/3; hw=math.sqrt(max(0,R*R-(y-cy)**2)); d.line([(cx-hw,y),(cx+hw,y)],fill=(90,150,240,90),width=5)
# Africa (lon,lat) rough outline, Congo-Brazzaville marked
AF=[(-17,21),(-16,26),(-13,28),(-9,32),(-6,35),(0,35.8),(10,37),(11,33),(20,32),(25,31.5),(32,31.3),(34,28),(37,22),(39,15),(43,12),(51,11.8),(48,5),(42,-1),(40,-5),(40,-11),(40.5,-15),(35,-22),(33,-26),(28,-33),(20,-34.8),(18,-32),(15,-27),(12,-18),(13,-12),(9,-1),(9,4),(5,5),(-2,4.8),(-8,4.5),(-13,8),(-15,11),(-17,14.7)]
def P(lon,lat): return (cx+ (lon-17)*R/46, cy - (lat-1)*R/46)
d.polygon([P(*p) for p in AF],fill=(255,190,70,255))
# Madagascar
d.polygon([P(*p) for p in [(44,-25),(47.5,-24.5),(50.4,-15.5),(49.3,-12),(44,-17)]],fill=(255,190,70,255))
bx,by=P(15.3,-4.3); d.ellipse((bx-22,by-22,bx+22,by+22),fill=(230,40,60,255)); d.ellipse((bx-44,by-44,bx+44,by+44),outline=(230,40,60,200),width=6)
# market line sweeping round the globe
pts=[(110,820),(260,770),(360,800),(470,700),(590,735),(720,600),(830,630),(1000,450)]
d.line(pts,fill=(255,255,255,255),width=22,joint="curve")
for x,y in pts[1:-1]: d.ellipse((x-14,y-14,x+14,y+14),fill=(255,255,255,255))
ex,ey=pts[-1]; d.polygon([(ex+52,ey-48),(ex-36,ey-36),(ex+18,ey+40)],fill=(255,255,255,255))
im=im.resize((640,640),Image.LANCZOS); im.save("assets/whatsapp-avatar.jpg",quality=92)
m=Image.new("L",(640,640),0); ImageDraw.Draw(m).ellipse((0,0,639,639),fill=255)
p=Image.new("RGB",(640,640),(255,255,255)); p.paste(im,(0,0),m); p.save("/tmp/avatar2-preview.png")
