"""Exercise the actual packaged WebEngine player, CSP, WASM worker and editor."""
import json
import os
import sys
import time
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

from PySide6.QtCore import QEventLoop, QTimer, QUrl
from PySide6.QtGui import QImage, QColor
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication, QMessageBox
from wallpaper_maker.app import Controller, WEB, view
from wallpaper_maker.models import Scene, Layer, SceneScript, World3D, Object3D, Keyframe
from wallpaper_maker.store import Store


def js(page, source):
    results = []
    loop = QEventLoop()
    page.runJavaScript(source, lambda result: (results.append(result), loop.quit()))
    QTimer.singleShot(2000, loop.quit)
    loop.exec()
    assert results, source
    return results[0]


def wait(page, expression):
    until = time.monotonic() + 6
    while time.monotonic() < until:
        if js(page, expression):
            return
        QTest.qWait(20)
    raise AssertionError((expression, js(page, "document.querySelector('#script-console,#error')?.textContent")))


def run():
    app = QApplication([])
    store = Store(Path(sys.argv[1]))
    source = """
const layer = luma.layers[0];
luma.on('tick', () => luma.set(layer, {x: 25}));
luma.on('pointermove', ({x}) => luma.set(layer, {opacity:x}));
luma.on('keydown', () => luma.set(layer, {visible:false}));
console.log('started');
"""
    scene = store.save(Scene(script=SceneScript(source=source), layers=[Layer(id="sample", type="text", keyframes={"x":[Keyframe(time=0,value=10)]})]), create=True)
    controller = Controller(app, store, scene.id)
    controller.show_editor()
    page = controller.editor.web.page()
    wait(page, "Boolean(window.luma?.getScene()) && !document.querySelector('#page-editor').hidden")
    js(page, "document.querySelector('[data-dock=scripts]').click()")
    assert js(page, "document.querySelector('#script-source').value") == source
    assert not js(page, "Boolean(luma.renderer.scripting.worker)")
    with patch.object(QMessageBox, 'exec', return_value=QMessageBox.StandardButton.Cancel):
        js(page, "document.querySelector('#script-run').click()")
        wait(page, "document.querySelector('#script-console').textContent.includes('cancelled')")
    with patch.object(QMessageBox, 'exec', return_value=QMessageBox.StandardButton.Yes):
        js(page, "document.querySelector('#script-run').click()")
        wait(page, "luma.renderer.scripting.overrides.get('2d/sample')?.x === 25")
    assert js(page, "luma.getScene().layers[0].x") == 50
    assert js(page, "document.querySelector('#save-state').textContent") == 'All changes saved'
    js(page, "document.querySelector('#script-input').dispatchEvent(new KeyboardEvent('keydown',{key:'a'}))")
    wait(page, "luma.renderer.scripting.overrides.get('2d/sample')?.visible === false")
    js(page, "document.querySelector('#live-inspector').open = true")
    wait(page, "document.querySelector('#inspect-events').textContent.includes('keydown a')")
    assert js(page, "document.querySelector('#inspect-values').textContent.includes('true → false')")
    js(page, "document.querySelector('#script-stop').click()")
    assert js(page, "luma.renderer.scripting.overrides.size") == 0
    # Editing script text creates one document history entry. Undo restores the
    # source without restarting it, redo restores the edit without authorizing it.
    js(page, """const input = document.querySelector('#script-source');
      input.value = 'console.log(42)'; input.dispatchEvent(new Event('input'));
      document.querySelector('#undo').click()""")
    assert js(page, "luma.getScene().script.source") == source
    js(page, "document.querySelector('#redo').click()")
    assert js(page, "luma.getScene().script.source") == "console.log(42)"
    assert not js(page, "Boolean(luma.renderer.scripting.worker)")
    # Create a library control through the editor, then edit the source and save.
    js(page, """document.querySelector('#script-definitions').click();
        document.querySelector('#control-json').value = JSON.stringify({pace:{type:'slider',label:'Speed',min:0,max:3,default:1}});
        document.querySelector('#control-apply').click()""")
    wait(page, "luma.getScene().script.controls?.pace?.default === 1")
    js(page, """input.value += ' '; input.dispatchEvent(new Event('input'));
        document.querySelector('#save-scene').click()""")
    wait(page, "document.querySelector('#save-state').textContent === 'All changes saved'")
    assert store.get(scene.id).script.controls['pace'].max == 3
    js(page, "document.querySelector('[data-page=library]').click()")
    wait(page, "!document.querySelector('#wallpaper-controls').hidden")
    js(page, """document.querySelector('#wallpaper-controls').click();
        const speed = document.querySelector('#modal-body input[type=range]');
        speed.value = '2'; speed.dispatchEvent(new Event('input'));
        document.querySelector('#modal-body form button').click()""")
    wait(page, "document.querySelector('#modal-body [role=status]').textContent === 'Controls saved'")
    assert store.settings().wallpaper_controls[scene.id] == {'pace':2}
    js(page, "document.querySelector('#modal-close').click()")
    widget = view()
    widget.show()
    widget.load(QUrl.fromLocalFile(str(WEB / "player.html")))
    player = widget.page()
    wait(player, "typeof configure === 'function'")
    def configure(source, approved=True, paused=False):
        scene.script = SceneScript(source=source)
        args = [scene.model_dump(), store.assets.as_uri() + '/', 30, paused, approved]
        js(player, "configure(..." + json.dumps(args) + ")")
    configure(source, approved=False)
    assert not js(player, "Boolean(player.scripting.worker)")
    configure(source)
    wait(player, "player.scripting.overrides.get('2d/sample')?.x === 25")
    event = {"type":"keydown", "key":"h", "repeat":False}
    host = SimpleNamespace(desktop_clicks=False,desktop_keys=SimpleNamespace(read=lambda: [event]), pause_reason="",
                           wallpapers={"__span__": SimpleNamespace(ready=True, script_allowed=True,
                                                                   paused=False, web=widget)})
    Controller.route_desktop_keys(host)
    wait(player, "player.scripting.overrides.get('2d/sample')?.visible === false")
    js(player, "player.scripting.pointer(.75,.2)")
    wait(player, "player.scripting.overrides.get('2d/sample')?.opacity === .75")
    configure(source, paused=True)
    t = js(player, "player.scripting.time")
    QTest.qWait(200)
    assert js(player, "player.scripting.time") == t
    configure(source)
    wait(player, f"player.scripting.time > {t}")
    configure("const blocked = [typeof fetch,typeof document,typeof qt,typeof process,typeof require,typeof Worker,typeof std,typeof os]; if (blocked.some(x => x !== 'undefined')) throw Error('host access'); luma.set(luma.layers[0],{x:1});")
    wait(player, "player.scripting.overrides.get('2d/sample')?.x === 1")
    for bad in ["while(true){}", "luma.on('tick',()=>{while(true){}})", "new ArrayBuffer(16*1024*1024)",
                "luma.set(luma.layers[0],{opacity:100})", "const = ;"]:
        configure(bad)
        wait(player, "!player.scripting.worker && Boolean(document.querySelector('#error').textContent)")
        assert js(player, "player.scripting.overrides.size") == 0
    # A second player receives an independent runtime. In span mode the host
    # supplies the unified viewport dimensions to a single player instance.
    assert not js(page, "Boolean(luma.renderer.scripting.worker)")
    configure(source, paused=True)
    assert not js(player, "Boolean(player.scripting.worker)")
    configure(source)
    wait(player, "player.scripting.overrides.get('2d/sample')?.x === 25")
    configure("const obj=luma.layers[0]; luma.set(obj,{x:20}); luma.on('tick',()=>luma.clear(obj,'x'));")
    wait(player, "player.scripting.overrides.has('2d/sample') && player.scripting.overrides.get('2d/sample').x === undefined")
    assert js(player, "player.value(player.scene.layers[0],'x',0)") == 10
    examples = Path(__file__).resolve().parents[1] / "examples/scripts"
    configure((examples / "breathe.js").read_text())
    wait(player, "player.scripting.overrides.get('2d/sample')?.scale > 1")
    configure((examples / "pointer.js").read_text())
    js(player, "player.scripting.pointer(.75,.5)")
    wait(player, "player.scripting.overrides.get('2d/sample')?.x === 52")
    configure((examples / "beacon.js").read_text())
    wait(player, "player.scripting.overrides.get('2d/sample')?.opacity === 1")
    configure("""
const authored = luma.layers[0];
luma.remove(authored);
const tile = luma.add('rect',{x:40,y:50,width:30,height:30,color:'#ee0000'});
const dot = luma.add('ellipse',{width:10,height:10,color:'#00ff00'});
luma.move(tile,10,0);
if (!luma.overlaps(tile,dot) || luma.get(tile,'x') !== 50) throw Error('geometry');
luma.order(dot,0);
luma.on('keydown',()=>luma.remove(tile));
""")
    js(player, "player.canvas.width=320; player.canvas.height=180; player.draw()")
    center = "Array.from(player.ctx.getImageData(player.canvas.width>>1,player.canvas.height>>1,1,1).data).join(',')"
    wait(player, f"{center} === '238,0,0,255'")
    js(player, "player.scripting.input({type:'keydown',key:'h',repeat:false})")
    wait(player, f"{center} === '0,255,0,255'")
    assert js(player, "player.scene.layers.length===1 && player.scene.layers[0].id==='sample'")
    configure("", approved=False)
    assert js(player, "player.scripting.drawLayers===null && player.scripting.overrides.size===0")
    for bad in ["for(let i=0;i<49;i++) luma.add('rect')", "luma.add('image',{asset:'file:///tmp/x'})",
                "luma.add('rect',{color:'bogus'})", "luma.set(luma.layers[0],{asset:'other.png'})",
                "const p=luma.add('rect'); luma.remove(p); luma.move(p,1,1)"]:
        configure(bad)
        wait(player, "!player.scripting.worker && Boolean(document.querySelector('#error').textContent)")
        assert js(player,"player.scripting.drawLayers===null")
    image = QImage(4,4,QImage.Format.Format_RGB32)
    image.fill(QColor('#2468ac'))
    path = Path(sys.argv[1]) / 'sprite.png'
    assert image.save(str(path))
    asset = store.import_asset(str(path))['asset']
    scene.layers.append(Layer(id='source',type='image',asset=asset,visible=False))
    configure("""
const source = luma.layers.find(layer=>layer.type==='image');
const copy = luma.sprite(source,{width:20,height:30});
luma.remove(source);
""")
    wait(player, f"{center} === '36,104,172,255'")
    assert js(player,"player.media.size === 1 && player.scene.layers[1].visible === false")
    scene.layers.pop()
    # Drive real sandbox batches on a paused render clock so game-over, catches
    # and restart are deterministic and independent of display refresh rate.
    configure((examples / "petal-catch.js").read_text())
    wait(player, "player.scripting.overrides.get('runtime/2')?.text?.includes('3 lives')")
    js(player,"player.setPlaying(false)")
    wait(player,"!player.scripting.busy")
    def batch(events):
        js(player,"player.scripting.send({events:" + json.dumps(events) + "})")
        wait(player,"!player.scripting.busy")
        assert js(player,"Boolean(player.scripting.worker)")
    def step():
        batch([dict(type='tick',time=1,loopTime=1,delta=.12)])
    batch([dict(type='keydown',key='ArrowRight')])
    assert js(player,"player.scripting.overrides.get('runtime/1').x") == 55
    score = "player.scripting.overrides.get('runtime/2').text"
    for _ in range(40):
        step()
        x = js(player,"player.scripting.overrides.get('runtime/4')?.x")
        if isinstance(x,(float,int)):
            batch([dict(type='pointermove',x=x/100,y=.9)])
        if '1 caught' in js(player,score):
            break
    assert '1 caught' in js(player,score)
    # Force misses by moving away from the lowest falling petal.
    for _ in range(170):
        x = js(player,"player.scripting.overrides.get(player.scripting.drawLayers.find(l=>l.type==='ellipse')?.id)?.x")
        if isinstance(x,(float,int)):
            batch([dict(type='pointermove',x=0 if x>50 else 1,y=.9)])
        step()
        if '0 lives' in js(player,score):
            break
    assert '0 lives' in js(player,score)
    batch([dict(type='keydown',key='r')])
    assert '0 caught' in js(player,score) and '3 lives' in js(player,score)
    configure("""
const dot=luma.add('rect',{x:0,y:0});
const label=luma.add('text');
let transitions='';
luma.trigger(dot,{center:[5,0],radius:1},e=>{
  transitions+=e.type+' ';
  luma.set(label,{text:transitions});
});
luma.on('keydown',e=>luma.set(dot,{x:Number(e.key)}));
""")
    wait(player,"player.scripting.drawLayers?.length===3")
    for x,expected in [(5,'enter '),(6,'enter '),(9,'enter exit '),(5,'enter exit enter ')]:
        js(player,"player.scripting.input("+json.dumps(dict(type='keydown',key=str(x)))+")")
        wait(player,f"player.scripting.overrides.get('runtime/1').x==={x}")
        assert js(player,"player.scripting.overrides.get('runtime/2').text")==expected
    if os.environ.get("LUMA_TEST_WEBGL"):
        scene.world = World3D(objects=[Object3D(id="sample")])
        configure("const mesh=luma.layers.find(l=>l.kind==='3d'); luma.set(mesh,{x:2,scale_y:3,rotation_z:90,opacity:.5,visible:false});")
        wait(player, "player.world3d?.items.get('sample')?.root.scale.y === 3")
        assert js(player, "player.world3d.items.get('sample').root.position.x") == 2
        assert js(player, "player.world3d.items.get('sample').root.visible") is False
        assert js(player, "player.world3d.items.get('sample').root.rotation.z") == 1.5707963267948966
        assert js(player, "player.world3d.items.get('sample').material.opacity") == .5
        configure("", approved=False)
        wait(player, "player.world3d.items.get('sample').root.visible && player.world3d.items.get('sample').root.scale.y===1")
        factory = store.import_bundle(str(examples.parent / 'switchyard-04.luma'))
        scene = factory
        args = [scene.model_dump(),store.assets.as_uri()+'/',30,False,True,{'pace':.5,'ink':'#abcdef','route':'Main bay'}]
        js(player,'configure(...'+json.dumps(args)+')')
        wait(player,"player.scripting.overrides.get('2d/counter')?.color === '#abcdef'")
        # Project the real mesh into the canvas and send a pointer event through the picker.
        js(player,"""window.clickMesh = id => {
          const world=player.world3d, root=world.items.get(id).root;
          const pos=root.position.clone().project(world.camera);
          player.scripting.input({type:'pointerdown',button:0,x:(1+pos.x)/2,y:(1-pos.y)/2});
        }; clickMesh('side-hood')""")
        wait(player,"player.scripting.overrides.get('3d/vane')?.rotation_y===45")
        js(player,"clickMesh('feed-hood')")
        wait(player,"player.world3d.instances.size===2")
        wait(player,"player.world3d.instances.values().next().value.root.position.z===2.1")
        js(player,"player.scripting.input({type:'keydown',key:'b',repeat:false})")
        wait(player,"player.world3d.instances.size===0")
        js(player,"window.originalWorker=player.scripting.worker; player.scripting.setControls({ink:'#abcdef',route:'Side bay',pace:2});")
        wait(player,"player.scripting.overrides.get('2d/key-1').text.includes('SIDE BAY')")
        js(player,"player.scripting.setControls({ink:'#ab00ef',route:'Main bay',pace:1})")
        wait(player,"player.scripting.overrides.get('2d/counter')?.color === '#ab00ef'")
        assert js(player,"player.scripting.worker===originalWorker")
        configure("""
const parts = ['crate-0','band-0'].map(id=>luma.layers.find(layer=>layer.id==='3d/'+id));
const group = luma.prefab(parts).spawn(1,0,1);
group.move(3,0,2);
""")
        wait(player, "player.world3d.instances.size===2 && [...player.world3d.instances.values()].every(o=>o.root.position.x===-2 && o.root.position.z===3)")
        configure("",approved=False)
        assert js(player,"player.world3d.instances.size") == 0
        configure("""
const kit=luma.prefab([luma.layers.find(layer=>layer.id==='3d/crate-0')]);
for(let i=0;i<16;i++)kit.spawn();
luma.on('tick',()=>{ for(let i=0;i<9;i++)kit.spawn(); });
""")
        wait(player,"document.querySelector('#error').textContent.includes('24 live instance parts')")
        assert js(player,"player.world3d.instances.size") == 0
    controller.timer.stop()
    controller.pointer_timer.stop()
    widget.hide()
    controller.editor.hide()


if __name__ == '__main__':
    run()
