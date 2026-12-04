"""Local voice-sync tools for a Hermes video turn. Paths stay inside that turn's workspace."""
import json
import re
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

VOICE_SCRIPTS = Path(__file__).resolve().parents[2] / 'production/voice-sync/scripts'
sys.path.insert(0, str(VOICE_SCRIPTS))
from timing import digest
from voice_sync import align_existing, dump, read, render
from workbench import DEFAULT_WORKBENCH_VOICE, bind_motion, confirmed_input, inside


def spoken_lines(source):
    role = 'narrator'
    lines = []
    for paragraph in re.split(r'\n\s*\n', source.strip()):
        paragraph = paragraph.strip()
        if re.match(r'^(?:>\s*)?(?:\*\*)?不朗读区', paragraph):
            break
        if paragraph.startswith('#') or paragraph == '---':
            continue
        label = re.match(r'^(?:\*\*)?(曦曦|旁白|xixi|narrator)[：:](?:\*\*)?\s*', paragraph)
        if label:
            role = 'xixi' if label[1] in ('曦曦', 'xixi') else 'narrator'
            paragraph = paragraph[label.end():]
        phrases = []
        for part in re.findall(r'[^。！？；，、：]+[。！？；，、：]*', paragraph):
            if phrases and len(phrases[-1]+part) <= 28 and phrases[-1][-1] not in '。！？；':
                phrases[-1] += part
            else:
                phrases.append(part)
        for phrase in phrases:
            phrase = phrase.strip()
            if not phrase:
                continue
            lines.append(dict(line_id=f'l{len(lines)+1:03d}', speaker=role,
                              display_text=phrase, spoken_text=phrase, language='Chinese', lang_code='zh'))
    return lines


def register_voice_tools(run_id, formats, report):
    from tools.registry import registry, tool_error

    root = Path.cwd()
    context = f'voice-input/{run_id}/context.json'
    voices = ['qinghe', 'serena', 'vivian', 'uncle-fu', 'dylan']
    bundle = None
    previous = None

    def synth(args, **kwargs):
        nonlocal bundle, previous
        try:
            voice = args.get('voice', DEFAULT_WORKBENCH_VOICE)
            rate = float(args['rate'])
            if voice not in voices or not .5 <= rate <= 2:
                raise ValueError('音色或语速无效')
            if previous and previous[:2] == (voice, rate):
                return previous[2]
            ctx, source = confirmed_input(inside(root, context))
            lines = spoken_lines(source.read_text(encoding='utf-8-sig'))
            if not lines or max(len(row['spoken_text']) for row in lines) > 180:
                raise ValueError('确认稿需要按可朗读的短句分段')
            prefix = Path(tempfile.mkdtemp(prefix=f'voice-{run_id}-', dir=root))
            req = dict(schema_version=1, confirmed=True, script_id='workbench-'+ctx['task_id'],
                       revision=str(ctx['revision']), source_sha256=ctx['source_sha256'],
                       script_sha256=digest(lines), lines=lines, voices=dict(narrator=voice, xixi=voice), cues=[],
                       workbench={k:ctx[k] for k in ('task_id','run_id','candidate_id','candidate_sha256','source_sha256')})
            dump(prefix/'request.json', req)
            common = dict(backend='auto', python=None, device='auto', align_python=None, align_device='auto',
                          max_chars=180, pause=.1, rate=rate, mp3=True, reuse=None)
            render(SimpleNamespace(**common, input=prefix/'request.json', out=prefix/'clips', audio_only=True))
            rows = read(prefix/'clips/segments.json')['lines']
            stamps = [dict(line_id=r['line_id'],audio_sha256=r['audio_sha256'],
                           words=[dict(text=r['spoken_text'],start=0,end=r['duration'])]) for r in rows]
            dump(prefix/'times.json', dict(method='measured_tts_phrase',granularity='phrase',lines=stamps))
            result = align_existing(SimpleNamespace(bundle=prefix/'clips', out=prefix/'aligned', timestamps=prefix/'times.json',
                                                    pause=.1, max_chars=180))
            bundle = str((prefix/'aligned').relative_to(root))
            report('status', message=f'Hermes 已生成配音 · {len(rows)} 段 · {result["duration"]:.1f} 秒')
            summary = json.dumps(dict(bundle=bundle, voice=voice, duration=result['duration'],
                                      captions=bundle+'/captions.json', audio=bundle+'/voice.wav'), ensure_ascii=False)
            previous = (voice, rate, summary)
            return summary
        except Exception as exc:
            return tool_error(str(exc))

    def bind(args, **kwargs):
        try:
            if bundle is None or args.get('format') not in formats:
                raise ValueError('请先在本轮生成音轨并选择本任务的画幅')
            out = f'motion/{run_id}/voiced/{args["format"]}.json'
            result = bind_motion(SimpleNamespace(workspace=root, context=context, bundle=bundle, plan=args['plan'], out=out))
            return json.dumps(result, ensure_ascii=False)
        except Exception as exc:
            return tool_error(str(exc))

    for name, handler, description, props, required in [
        ('synthesize_narration', synth, '从本轮确认稿生成单音色 AI 配音，默认清禾，旁白和曦曦共用这个音色。仅在用户要求配音时调用一次。',
         {'voice':{'type':'string','enum':voices,'default':DEFAULT_WORKBENCH_VOICE},
          'rate':{'type':'number','minimum':.5,'maximum':2}}, ['rate']),
        ('bind_narration', bind, '将本轮音轨与实测字幕绑定到你编排的镜头草稿。各镜时长按帧对齐，总长向上取整到一帧。',
         {'plan':{'type':'string'},'format':{'type':'string','enum':formats}}, ['plan','format'])]:
        registry.register(name=name,toolset='mxstudio_motion',handler=handler,schema=dict(name=name,description=description,
                          parameters=dict(type='object',properties=props,required=required)))
