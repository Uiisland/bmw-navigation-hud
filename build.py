from pathlib import Path
import gzip, hashlib, io, json, tarfile, xml.etree.ElementTree as ET
from PIL import Image,ImageDraw

base=Path(__file__).resolve().parent
dist=base/'dist'
version='0.3.41'
tool_version='0.3.41'
app_id='kai_g38_hud'
tool_id='g38-hud-capture'
app_title='BMW 导航 HUD'
tool_title='BMW Navigation HUD Service'
unit=tool_id+'.service'
ui=base/'app/package/rhmiData'
layout=ui/'uiDescriptions/ID7'
texts=ui/'variantGroups/Common/texts'
icons=ui/'variantGroups/Common/images'

def write_json(path,data):
    path.parent.mkdir(exist_ok=True,parents=True)
    path.write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')

app={'schema':1,'id':app_id,'version':version,'tree':'package','modules':['src/app.js','src/navigation.js','src/qr.js','src/qrcodegen.js'],
     'sdk':['oap-sdk/src/core/OnlineApp.js','oap-sdk/src/logging/logging'],'mguHmi':['ID7']}
write_json(base/'app/mgu-app.json',app)
pkg=base/'app/package'
metadata={'name':app_id,'version':version,'description':'CarPlay 导航数据与高德图像引导 HUD',
          'main':'javascript/runner.js','private':True,'mguHmi':['ID7'],'mguAppStartType':'autostart',
          'files':['package.json','npm-shrinkwrap.json','config','manifest.json','permissions.json','rhmiData','javascript'],
          'dependencies':{'oap-sdk':'24.10.2'},'engines':{'node':'>=8.7.0'},
          'oapAppSettings':{'maxDiskUsage':26214400,'cpuLimit':15,'memoryThresholdKB':98304,
          'priority':'PRIO_MEDIUM','visibility':'FOREGROUND','latencyClass':'FOREGROUND',
          'loggingId':'G38H','userLoginRequired':False,'backgroundPriority':150,'someipManifest':'manifest.json'}}
write_json(pkg/'package.json',metadata)
write_json(pkg/'config/base.json',{})
write_json(pkg/'npm-shrinkwrap.json',{'name':app_id,'version':version,'lockfileVersion':1,'requires':True,'dependencies':{}})
for filename in ('manifest.json', 'permissions.json'):
    json.loads((pkg/filename).read_text(encoding='utf8'))
description={'schemaVersion':'1.3.0','application':{
    'uuid':'26d4d80d-62c0-42df-a5df-a305f7657f4e','type':'OnlineApp','name':app_id,
    'vendor':'Kai','version':version,'defaultLanguage':'en_GB',
    'uiDescriptions':[{'applicationFilePath':'./uiDescriptions/ID7/application.xml',
                       'uiDescriptionFilePath':'./uiDescriptions/ID7/uiDescription.json','hmi':['ID7']}],
    'stringBundleUuid':'94dadbad-5b9c-4ca9-a4b3-39913c7fab76',
    'resourceBundleUuid':'f53246d7-38a0-42da-8caa-bafd785fbf00',
    'variantGroups':[{'stringsPath':'./variantGroups/Common/texts','resourcesPath':'./variantGroups/Common/images',
                      'hmi':['ID7'],'brands':['BMW']}],
    'entryPoints':[{'name':app_id,'uuid':'60bc12db-485d-4816-9426-fe70fa9b5455','textId':'SID_G38_TITLE',
                    'icon':'g38hud.png','insertionStateId':20974,'insertionFocusId':2,
                    'insertionMode':'INSERT_BELOW','insertionOrder':0,'insertionPriority':0,
                    'previewType':'NONE','bookmarkable':True,'private':None,'appearance':'DEFAULT',
                    'isGroupHeader':False,'insertionGroup':0}]}}
write_json(ui/'application.json',description)
write_json(texts/'en_GB.json',{'SID_G38_TITLE':'BMW Navigation HUD'})
write_json(texts/'zh_CN.json',{'SID_G38_TITLE':app_title})
icons.mkdir(exist_ok=True,parents=True)
im=Image.new('RGB',(140,140),'#142028')
paint=ImageDraw.Draw(im)
paint.rounded_rectangle((23,33,117,105),radius=14,outline='#83e7d4',width=5)
paint.line(((49,84),(49,64),(60,53),(86,53)),fill='#f3fbfb',width=7,joint='curve')
paint.line(((75,42),(86,53),(75,64)),fill='#f3fbfb',width=7,joint='curve')
im.save(icons/'g38hud.png')
widget_root=ET.Element('application')
container=ET.SubElement(widget_root,'container',id='1',type='state',widget='LT_State_Wide')
title=ET.SubElement(container,'layoutGroup',id='100',name='Titlebar')
listing=ET.SubElement(container,'layoutGroup',id='200',name='List')
ET.SubElement(listing,'property',id='3',value='1')
components={}
def component(group,id,kind,name,label,visible,widget=None):
    props={'id':str(id),'type':kind}
    if widget: props.update(widget=widget)
    node=ET.SubElement(group,'component',props)
    ET.SubElement(node,'property',id='2',value=str(int(visible)))
    properties={'Visible':{'value':int(visible),'type':'UInt'}}
    if kind!='title':
        focus=3 if kind=='button' else 0
        ET.SubElement(node,'property',id='3',value=str(focus))
        properties['Focusable']={'value':focus,'type':'UInt'}
    rows=[{}] if label is None else [{'Text':{'value':label,'type':'StringId' if kind=='title' else 'Text'}}]
    components[str(id)]={'type':kind,'name':name,'properties':properties,'rows':rows}
component(title,10,'title','hudTitle','SID_G38_TITLE',True)
component(listing,11,'label','hudStatus','连接取帧服务…',True,'LT_Label_1Row')
component(listing,12,'label','hudPhoneQr',None,False,'LT_Label_1Graphic_Scalable')
rows=['phoneOpen','phoneClose','dataReplay','liveStart','stop',
      'lane','service','eta',
      'hudCalibrate','hudLeft','hudRight','hudUp','hudDown','hudNarrower','hudWider','hudSmaller','hudLarger','hudReset',
      'autoLaunch','pauseInSport']
for id,name in enumerate(rows,20):
    component(listing,id,'button','hud_'+name,'',False,'LT_Button_1Row')
write_json(layout/'uiDescription.json',{'schemaVersion':'1.3.0','containers':{'1':{
           'type':'state','name':'ST_OnlineApps_G38Hud','components':components}}})
ET.ElementTree(widget_root).write(layout/'application.xml',encoding='utf-8',xml_declaration=True)
xml_ids={n.get('id') for n in ET.parse(layout/'application.xml').iterfind('.//component')}
assert xml_ids==set(components)
from build_maneuvers import maneuver_icons, trip_icons
navigation_icons=maneuver_icons()
(base/'tool/files/maneuver-icons.json').write_text(json.dumps(navigation_icons,separators=(',',':'))+'\n', encoding='utf8')
(base/'tool/files/trip-icons.json').write_text(json.dumps(trip_icons(navigation_icons['destination']),separators=(',',':'))+'\n', encoding='utf8')
map_image=Image.new('RGBA',(144,164),'#14212d')
map_draw=ImageDraw.Draw(map_image)
map_draw.rounded_rectangle((6,8,52,43),radius=4,fill='#2c4a38')
map_draw.rounded_rectangle((99,87,137,153),radius=4,fill='#2c4a38')
for road in [((0,63),(143,63)),((77,0),(77,163))]:
    map_draw.line(road,fill='#78949e',width=19)
    map_draw.line(road,fill='#344958',width=15)
map_draw.line(((77,131),(77,70),(70,63),(24,63)),fill='#9cfaff',width=6,joint='curve')
map_draw.polygon(((16,63),(30,54),(30,72)),fill='#9cfaff')
map_draw.ellipse((68,122,86,140),fill='#ebfdff')
map_draw.polygon(((77,125),(82,136),(77,134),(72,136)),fill='#174663')
(base/'tool/files/replay-junction.rgba').write_bytes(map_image.tobytes())
tool={'id':tool_id,'kind':'tool','version':tool_version,'title':tool_title,
      'description':'Local center display capture and HUD crop rendering','mguHmi':['ID7'],
      'requires':{'cluster-render':'0.4.1'},'uninstallable':True,
      'files':[{'path':p.name,'from':'files/'+p.name,'mode':'0644',
                'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in sorted((base/'tool/files').iterdir())],
      'units':[{'name':unit,'from':'units/'+unit}],
      'enable':[{'unit':unit,'target':'multi-user.target'}],'restart':[unit]}
write_json(base/'tool/component.json',tool)

dist.mkdir(exist_ok=True)
def archive(name,payload):
    raw=io.BytesIO()
    with tarfile.open(fileobj=raw,mode='w',format=tarfile.USTAR_FORMAT) as tar:
        for entry,data in sorted(payload.items()):
            meta=tarfile.TarInfo(entry)
            meta.size,meta.mode=len(data),0o644
            tar.addfile(meta,io.BytesIO(data))
    archive_bytes=gzip.compress(raw.getvalue(),mtime=0)
    path=dist/name
    path.write_bytes(archive_bytes)
    with tarfile.open(path) as tar:
        assert set(tar.getnames())==set(payload)
        for item in tar.getmembers():
            assert item.isfile() and tar.extractfile(item).read()==payload[item.name]
    return {'name':name,'url':name,'size':len(archive_bytes),'sha256':hashlib.sha256(archive_bytes).hexdigest()}

packages=[]
for kind,name in [('tool',tool_id),('app',app_id)]:
    folder=base/kind
    payload={p.relative_to(folder).as_posix():p.read_bytes() for p in folder.rglob('*') if p.is_file()}
    component_version=version if kind=='app' else tool_version
    artifact=archive(name+'@'+component_version+'.tgz',payload)
    item={'id':name,'kind':kind,'version':component_version,'title':app_title if kind=='app' else tool_title,
          'artifact':artifact,'mguHmi':['ID7'],'uninstallable':True}
    if kind=='app':
        item.update(build='unit',requires={tool_id:tool_version})
    else:
        item.update(requires=tool['requires'],optional=True)
    packages.append(item)
write_json(dist/'catalog.json',{'schema':2,'components':packages})
for item in packages:
    p=dist/item['artifact']['name']
    assert hashlib.sha256(p.read_bytes()).hexdigest()==item['artifact']['sha256']
    print(p,item['artifact']['size'])
