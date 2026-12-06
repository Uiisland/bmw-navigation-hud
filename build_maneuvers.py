from PIL import Image, ImageDraw, ImageOps
from pathlib import Path

# Draw at 4x so the HUD receives antialiased edges at its native glyph height.
def maneuver_icons():
    icons = {}
    for name in ('straight', 'left', 'slight_left', 'hard_left', 'uturn_left', 'roundabout', 'destination'):
        im = Image.new('L', (160, 160))
        pen = ImageDraw.Draw(im)
        def polygon(points):
            pen.polygon([(4*x, 4*y) for x,y in points], fill=255)
        if name == 'left':
            polygon([(33,37),(27,37),(27,17),(25,15),(14,15),(14,21),(3,12),(14,3),(14,9),(26,9),(31,11),(33,15)])
        elif name == 'straight':
            polygon([(17,37),(17,15),(10,15),(20,3),(30,15),(23,15),(23,37)])
        elif name == 'slight_left':
            polygon([(31,37),(25,37),(25,26),(13,14),(9,19),(6,4),(21,7),(17,10),(31,24)])
        elif name == 'hard_left':
            polygon([(33,37),(27,37),(27,13),(25,12),(14,24),(19,28),(4,31),(6,16),(10,20),(22,7),(28,6),(33,11)])
        elif name == 'uturn_left':
            pen.arc((34,20,128,120),180,360,fill=255,width=24)
            polygon([(26,16),(32,16),(32,37),(26,37)])
            polygon([(8,16),(14,16),(14,23),(20,23),(11,35),(2,23),(8,23)])
        elif name == 'roundabout':
            pen.arc((22,23,133,137),30,324,fill=255,width=23)
            polygon([(24,12),(34,10),(32,2)])
        else:
            polygon([(7,37),(7,4),(12,4),(12,37)])
            polygon([(12,5),(33,5),(27,12),(33,19),(12,19)])
        icons[name] = im
        if 'left' in name:
            icons[name.replace('left','right')] = ImageOps.mirror(im)
    return {name:list(im.resize((40,40),Image.Resampling.LANCZOS).tobytes()) for name,im in icons.items()}


def trip_icons(arrival):
    icons = {'arrival': arrival}
    route = Image.new('L', (160,160))
    draw = ImageDraw.Draw(route)
    draw.line([(34,48),(106,48),(120,59),(120,77),(105,90),(51,90),
               (36,102),(36,120),(50,133),(112,133)], fill=255, width=16, joint='curve')
    draw.ellipse((22,36,46,60), fill=255)
    draw.ellipse((100,121,124,145), fill=255)
    clock = Image.new('L', (160,160))
    draw = ImageDraw.Draw(clock)
    draw.ellipse((17,17,143,143), fill=255)
    draw.line([(80,48),(80,80),(59,102)], fill=0, width=13, joint='curve')
    for name, image in [('remaining',route),('duration',clock)]:
        icons[name] = list(image.resize((40,40),Image.Resampling.LANCZOS).tobytes())
    return icons
