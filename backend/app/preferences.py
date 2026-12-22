import math
import re

def validated_preferences(value,strict=True):
    """Reject new invalid values; ignore corrupt legacy settings on reads."""
    if not isinstance(value,dict):
        if strict:raise ValueError('阅读设置格式无效')
        return {}
    result={}
    for key,item in value.items():
        if key in ['tapToTurn','swipeToTurn','pdfCrop','chapterPage','runningHead']:valid=type(item) is bool
        elif key=='theme':valid=item in ['light','warm','dark','system']
        elif key=='chapterInfo':valid=item in ['off','screens','time']
        elif key=='paperEffect':valid=item in ['flat','soft','book']
        elif key=='fontWeight':valid=type(item) is int and item in (300,400,500,600,700)
        elif key in ('letterSpacing','paragraphSpacing'):
            low,high=(0,.15) if key=='letterSpacing' else (.5,2)
            valid=type(item) in (float,int) and low<=item<=high
        elif key=='font':
            # Map saved presets and incoming preferences from older clients.
            if isinstance(item,str):
                item={'kai':'serif','fang':'serif','round':'sans','book':'serif'}.get(item,item)
            valid=isinstance(item,str) and (item in ('serif','sans','system','mono')
                or re.fullmatch(r'local-[0-9a-f]{32}',item) is not None)
        elif key=='readingColumns':valid=item=='auto' or type(item) is int and item in [1,2]
        elif key=='epubColors':valid=item in ['publisher','reader']
        elif key=='epubTypography':valid=item in ['publisher','custom']
        elif key=='pdfFit':valid=item in ['page','width']
        elif key=='textWidthMode':valid=item in ['auto','fixed','fill']
        elif key in ['fontSize','margin','textWidth','idle','lineHeight']:
            low,high={'fontSize':(12,48),'margin':(16,80),'textWidth':(480,1600),'idle':(2,30),'lineHeight':(1.3,2.4)}[key]
            valid=type(item) in [int,float] and math.isfinite(item) and low<=item<=high and (key=='lineHeight' or int(item)==item)
        else:valid=False
        if valid:result[key]=item
        elif strict:raise ValueError('阅读设置无效，请使用界面提供的字号、间距和选项')
    return result
