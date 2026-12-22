"""按依赖把全部检验跑一遍，日志写到 $EXETER_ROB/work/logs。先跑一次 fetch.py 下载数据。

python3 run_all.py            跑全部（4 核约 32 分钟，其中 opt_ 约 10 分钟、imp_ 约 7 分钟）
python3 run_all.py c2 d456    只跑这几个（不自动补跑依赖）
"""

import os
import subprocess
import sys
import threading
import time

from paths import ROB

HERE = os.path.dirname(os.path.abspath(__file__))
LOGS = ROB + '/work/logs'
SLOTS = os.cpu_count() or 4

# 名字: (依赖, 占几个核, 命令行参数)
JOBS = {
    # 数据与上游重算
    'a1_dump.mjs': ([], 1, []),
    'bw_build': ([], 1, []),
    'members_panel': (['bw_build'], 1, []),
    # A 数据、实现、时点
    'a2_check': (['a1_dump.mjs'], 1, []),
    'a2_random': (['a1_dump.mjs'], 1, []),
    'a3': (['a1_dump.mjs'], 1, []),
    'a4': (['a1_dump.mjs'], 1, []),
    'a4b': (['a1_dump.mjs'], 1, []),
    'a5_all': (['a1_dump.mjs', 'bw_build'], 1, []),
    'a5_bw': (['a1_dump.mjs', 'bw_build'], 1, []),
    'a5_credit': (['a1_dump.mjs'], 1, []),
    'a5_ups': (['a1_dump.mjs', 'bw_build'], 1, []),
    'a5_vx': (['a1_dump.mjs', 'bw_build'], 1, []),
    'a6_bw 2015-09-30': (['bw_build'], 1, ['2015-09-30']),
    'a6_bw 2020-03-16': (['bw_build'], 1, ['2020-03-16']),
    'a6_bw 2024-08-05': (['bw_build'], 1, ['2024-08-05']),
    'a6_rest': (['a1_dump.mjs', 'bw_build'], 1, []),
    'a7_panels': (['a1_dump.mjs'], 1, []),
    'a7_ev2': (['a1_dump.mjs'], 1, []),
    'a7_gfsi': (['a1_dump.mjs'], 1, []),
    'a7_more': (['a1_dump.mjs', 'bw_build'], 1, []),
    # B 上游
    'b_oat': (['a1_dump.mjs', 'bw_build'], 1, []),
    'b1c_parts': (['a1_dump.mjs', 'bw_build'], 1, []),
    'b2_members': (['a1_dump.mjs', 'members_panel'], 3, []),
    'b2b_yellow': (['a1_dump.mjs', 'members_panel'], 1, []),
    'b3678': (['a1_dump.mjs', 'bw_build'], 1, []),
    'b5_gfsi': (['a1_dump.mjs', 'bw_build'], 1, []),
    'b9_quality': (['a1_dump.mjs', 'bw_build'], 4, []),
    'b10_solo': (['a1_dump.mjs', 'bw_build'], 1, []),
    # C 策略层
    'c2_joint': (['a1_dump.mjs', 'bw_build'], 4, []),
    'c3_ablate': (['a1_dump.mjs'], 1, []),
    'c4_events': (['a1_dump.mjs'], 1, []),
    'c5_time': (['a1_dump.mjs'], 1, []),
    'c6_exec': (['a1_dump.mjs'], 1, []),
    'c7_assets': (['a1_dump.mjs'], 1, []),
    'c7b_tool': (['a1_dump.mjs'], 1, []),
    'c8_long': (['a1_dump.mjs'], 1, []),
    # D 统计
    'd12_placebo': (['a1_dump.mjs'], 4, []),
    'd1b_split': (['a1_dump.mjs'], 3, []),
    'pool': (['a1_dump.mjs', 'bw_build'], 4, []),
    'd3_mine': (['pool'], 3, []),
    'd456': (['pool'], 1, []),
    'd7_boot': (['a1_dump.mjs'], 4, []),
    'd7_boot pool': (['pool'], 4, ['pool']),
    'd89': (['a1_dump.mjs'], 1, []),
    # E 运行
    'e1_replay.mjs': (['a1_dump.mjs'], 1, []),
    'e1_compare': (['e1_replay.mjs'], 1, []),
    'e1b_dec': (['e1_compare'], 1, []),
    'e1_div': (['a1_dump.mjs'], 1, []),
    'e2_stale': (['e1_compare'], 1, []),
    # 方案外
    'x1_noise': (['a1_dump.mjs', 'bw_build'], 3, []),
    'x2_variants': (['a1_dump.mjs', 'bw_build'], 4, []),
    'x3_red': (['a1_dump.mjs', 'bw_build'], 1, []),
    'x4_final': (['x2_variants'], 4, []),
    'x5_facts': (['e1_compare'], 1, []),
    'x6_ccc_oos': (['a1_dump.mjs'], 1, []),
    'x7_gfsi_drop': (['a1_dump.mjs'], 4, []),
    # 稳健性优化：事先写定的部分
    'opt_check': (['a1_dump.mjs'], 1, []),
    'opt_single': (['a1_dump.mjs', 'bw_build'], 4, []),
    'opt_old': (['a1_dump.mjs'], 1, []),
    'opt_judge': (['opt_single', 'opt_old'], 1, []),
    'opt_ens': (['a1_dump.mjs', 'bw_build'], 4, []),
    'opt_combo': (['a1_dump.mjs', 'bw_build'], 4, []),
    # 稳健性优化：方案外
    'opt_ci': (['opt_single', 'opt_ens', 'opt_combo'], 1, []),
    'opt_split': (['a1_dump.mjs', 'bw_build'], 4, []),
    'opt_band': (['a1_dump.mjs', 'bw_build'], 4, []),
    'opt_rec': (['a1_dump.mjs', 'bw_build'], 4, []),
    'opt_rec 1y': (['a1_dump.mjs', 'bw_build'], 4, ['1y']),
    'opt_rec_judge': (['opt_rec', 'opt_rec 1y'], 1, []),
    'opt_now': (['a1_dump.mjs', 'bw_build'], 1, []),
    'opt_site': (['opt_now'], 1, []),
    'opt_pub': (['a1_dump.mjs', 'bw_build'], 1, []),
    'opt_late': (['a1_dump.mjs', 'bw_build'], 1, []),
    'opt_facts': (['opt_rec', 'opt_rec 1y'], 1, []),
    # 少损失一点年化：摸底，正式对照（202），换种子复核（203）
    'imp_diag': (['a1_dump.mjs', 'bw_build'], 1, []),
    'imp_scan': (['a1_dump.mjs', 'bw_build'], 4, []),
    'imp_main 202': (['a1_dump.mjs', 'bw_build'], 4, ['202']),
    'imp_judge 202': (['imp_main 202'], 1, ['202']),
    'imp_main 203': (['a1_dump.mjs', 'bw_build'], 4, ['203']),
    'imp_judge 203': (['imp_main 203'], 1, ['203']),
    'imp_old': (['a1_dump.mjs'], 1, []),
    'imp_exact': (['a1_dump.mjs', 'bw_build'], 1, []),
    'imp_facts': (['a1_dump.mjs', 'bw_build'], 1, []),
    'imp_long': ([], 1, []),
}


def main():
    os.makedirs(LOGS, exist_ok=True)
    picked = [n for n in JOBS if not sys.argv[1:] or any(n.startswith(a) for a in sys.argv[1:])]
    env = dict(os.environ, NUMBA_NUM_THREADS='1', OMP_NUM_THREADS='1', OPENBLAS_NUM_THREADS='1', PYTHONUNBUFFERED='1')
    lock = threading.Condition()
    waiting, done, failed, free = list(picked), set(), [], SLOTS

    def run(name, slots):
        nonlocal free
        script = name.split()[0]
        cmd = ['node', script] if script.endswith('.mjs') else [sys.executable, script + '.py']
        start = time.time()
        with open(f"{LOGS}/{name.replace(' ', '_')}.log", 'w') as log:
            code = subprocess.run(cmd + JOBS[name][2], cwd=HERE, env=env, stdout=log, stderr=subprocess.STDOUT).returncode
        with lock:
            print(f"{'完成' if code == 0 else '失败'} {name:20s} {time.time() - start:6.0f} 秒", flush=True)
            (failed.append(name) if code else done.add(name))
            free += slots
            lock.notify_all()

    threads = []
    with lock:
        while waiting:
            ready = [n for n in waiting if all(d in done or d not in picked for d in JOBS[n][0])]
            blocked = [n for n in waiting if any(d in failed for d in JOBS[n][0])]
            for n in blocked:
                print('跳过', n, '（依赖失败）')
                waiting.remove(n)
                failed.append(n)
            job = next((n for n in ready if min(JOBS[n][1], SLOTS) <= free), None)
            if job:
                waiting.remove(job)
                slots = min(JOBS[job][1], SLOTS)
                free -= slots
                threads.append(threading.Thread(target=run, args=(job, slots)))
                threads[-1].start()
            elif waiting and not blocked:
                lock.wait()
    for t in threads:
        t.join()
    print('全部完成' if not failed else '失败：' + '、'.join(failed))
    sys.exit(bool(failed))


if __name__ == '__main__':
    main()
