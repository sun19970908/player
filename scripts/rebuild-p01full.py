# -*- coding: utf-8 -*-
"""Sync/rebuild characters/p01full/ cleanly from upstream characters/p01/.

Usage:
  python scripts/rebuild-p01full.py
  python scripts/rebuild-p01full.py --lower path/to/4x_upscaled_fullbody.png

When upstream updates characters/p01/ (new expressions, new rig.parts/chains,
updated textures), run this script to sync p01full automatically without merge
conflicts:
- Keeps all non-body textures 1:1 from p01 (shifted by DX=148 on 1536x2912 canvas)
- Preserves the HD lower body (from --lower if given, otherwise from existing
  characters/p01full/textures/body.webp below y=1100)
- Updates cover.webp (exact 512x1024 VP8X <120KB) and runs LivLiv 4.x checks.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

REPO = Path(__file__).resolve().parent.parent
P01 = REPO / "characters" / "p01"
DST = REPO / "characters" / "p01full"

W, H = 1536, 2912
DX, DY = 148, 0
S_Q = 0.5200
K = 1.0 / S_Q
OX, OY = 227.4, 4.0


def cutout_white_bg(rgba: np.ndarray) -> np.ndarray:
    arr = rgba.copy()
    rgb = arr[:, :, :3]
    is_white = (
        (rgb[:, :, 0] > 234)
        & (rgb[:, :, 1] > 234)
        & (rgb[:, :, 2] > 234)
        & ((rgb.max(axis=2) - rgb.min(axis=2)) < 15)
    )
    _, labels = cv2.connectedComponents(is_white.astype(np.uint8), connectivity=4)
    border = set(labels[0, :]) | set(labels[-1, :]) | set(labels[:, 0]) | set(labels[:, -1])
    border.discard(0)
    bg_mask = np.isin(labels, list(border))
    arr[bg_mask, 3] = 0

    dil = cv2.dilate(bg_mask.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
    halo = dil & (~bg_mask)
    lum = rgb.mean(axis=2)
    halo_bright = halo & (lum > 195) & ((rgb.max(axis=2) - rgb.min(axis=2)) < 22)
    arr[halo_bright, 3] = np.clip((248 - lum[halo_bright]) * 4.8, 0, 255).astype(np.uint8)
    return arr


def load_lower_canvas(lower_path: Path | None) -> np.ndarray:
    q_canv = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    if lower_path is not None:
        im4x = Image.open(lower_path).convert("RGBA")
        im_cut = Image.fromarray(cutout_white_bg(np.array(im4x)))
        qw, qh = int(round(1024 * K)), int(round(1536 * K))
        q_up = im_cut.resize((qw, qh), Image.Resampling.LANCZOS)
        qx0 = int(round(DX - OX * K))
        qy0 = int(round(DY - OY * K))
        q_canv.alpha_composite(q_up, (qx0, qy0))
        return np.array(q_canv)

    existing_model = DST / "model.json"
    existing_body = DST / "textures" / "body.webp"
    assert existing_model.exists() and existing_body.exists(), (
        "No --lower image passed and existing p01full body not found."
    )
    em = json.loads(existing_model.read_text(encoding="utf-8"))
    bl = next(l for l in em["layers"] if l["id"] == "body")
    q_canv.alpha_composite(Image.open(existing_body).convert("RGBA"), (bl["x"], bl["y"]))
    return np.array(q_canv)


def make_cover_512x1024(comp: Image.Image) -> Image.Image:
    scale = min(512.0 / W, 1024.0 / H)
    cw = max(1, int(round(W * scale)))
    ch = max(1, int(round(H * scale)))
    resized = comp.resize((cw, ch), Image.Resampling.LANCZOS)
    cover = Image.new("RGBA", (512, 1024), (0, 0, 0, 0))
    cover.alpha_composite(resized, ((512 - cw) // 2, 1024 - ch))
    return cover


def rebuild(lower_path: Path | None) -> None:
    assert (P01 / "model.json").exists(), f"Missing {P01 / 'model.json'}"
    q_arr = load_lower_canvas(lower_path)

    p01_m = json.loads((P01 / "model.json").read_text(encoding="utf-8"))
    body_layer_orig = next(l for l in p01_m["layers"] if l["id"] == "body")
    p01_body = Image.open(P01 / body_layer_orig["texture"]).convert("RGBA")
    p_canv = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    p_canv.alpha_composite(p01_body, (body_layer_orig["x"] + DX, body_layer_orig["y"] + DY))
    p_arr = np.array(p_canv)

    # Strip any upper-hair artifacts outside p01 body silhouette above y=1280
    p_solid = (p_arr[:, :, 3] > 20).astype(np.uint8)
    p_near = cv2.dilate(p_solid, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (55, 55))) > 0
    q_clean = q_arr.copy()
    hair_zone = np.zeros((H, W), dtype=bool)
    hair_zone[:1280, :] = ~p_near[:1280, :]
    q_clean[hair_zone, 3] = 0

    # Blend across flat waistband + mid-forearms (y=1100..1170)
    ys = np.arange(H, dtype=np.float32)[:, None]
    w_p = np.clip((1170.0 - ys) / 70.0, 0.0, 1.0)
    w_q = 1.0 - w_p

    pa = p_arr[:, :, 3:4].astype(np.float32) / 255.0
    qa = q_clean[:, :, 3:4].astype(np.float32) / 255.0
    prgb = p_arr[:, :, :3].astype(np.float32) * pa
    qrgb = q_clean[:, :, :3].astype(np.float32) * qa

    out_a = pa * w_p[:, :, None] + qa * w_q[:, :, None]
    out_rgb_pm = prgb * w_p[:, :, None] + qrgb * w_q[:, :, None]
    out_rgb = np.where(out_a > 1e-4, out_rgb_pm / np.maximum(out_a, 1e-4), 0.0)
    body_full = np.concatenate(
        [np.clip(out_rgb, 0, 255), np.clip(out_a * 255.0, 0, 255)], axis=2
    ).astype(np.uint8)

    by, bx = np.where(body_full[:, :, 3] > 2)
    bx0 = max(0, int(bx.min()) - 4)
    by0 = max(0, int(by.min()) - 4)
    bx1 = min(W, int(bx.max()) + 5)
    by1 = min(H, int(by.max()) + 5)
    bw, bh = bx1 - bx0, by1 - by0
    bottom_y = int(by.max())

    tex_dst = DST / "textures"
    tmp_tex = DST / ".tmp_textures"
    if tmp_tex.exists():
        shutil.rmtree(tmp_tex)
    tmp_tex.mkdir(parents=True, exist_ok=True)
    for src_file in sorted((P01 / "textures").glob("*")):
        if src_file.is_file() and src_file.name != "body.webp":
            shutil.copy2(src_file, tmp_tex / src_file.name)
    Image.fromarray(body_full[by0:by1, bx0:bx1]).save(
        tmp_tex / "body.webp", format="WEBP", quality=96, method=6
    )
    if tex_dst.exists():
        shutil.rmtree(tex_dst)
    tmp_tex.rename(tex_dst)

    if (P01 / "avatar.webp").exists():
        shutil.copy2(P01 / "avatar.webp", DST / "avatar.webp")

    nm = json.loads(json.dumps(p01_m))
    nm["name"] = "Kujira Full"
    nm["canvas"] = [W, H]
    nm["requires"] = ["full_body"]
    nm["x-rebuild"] = "full-body derivative from p01 (K=1.9231 lower body, DX=148)"

    rig = nm.setdefault("rig", {})
    rig["lattice"] = 12
    # the chest spring is off in upstream p01 (bust 0); this build keeps a soft one, the app's click feedback and
    # idle sway look better with it. Rebuilds must not drop it back to 0.
    rig.setdefault("body", {})["bust"] = 1.0
    for part in rig.get("parts", []):
        if "center" in part:
            part["center"] = [round(part["center"][0] + DX, 2), round(part["center"][1] + DY, 2)]
        for cut in part.get("cuts", []):
            if cut.get("axis") == "x":
                cut["from"] = round(cut["from"] + DX, 2)
                cut["to"] = round(cut["to"] + DX, 2)
            elif cut.get("axis") == "y":
                cut["from"] = round(cut["from"] + DY, 2)
                cut["to"] = round(cut["to"] + DY, 2)
        if "mask" in part and "origin" in part["mask"]:
            part["mask"]["origin"] = [
                int(part["mask"]["origin"][0] + DX),
                int(part["mask"]["origin"][1] + DY),
            ]
    for chain in rig.get("chains", []):
        if "points" in chain:
            chain["points"] = [[round(p[0] + DX, 2), round(p[1] + DY, 2)] for p in chain["points"]]

    A = nm["anchors"]
    A["head"]["cx"] = round(A["head"]["cx"] + DX, 2)
    A["head"]["cy"] = round(A["head"]["cy"] + DY, 2)
    A["face"] = [
        round(A["face"][0] + DX, 2),
        round(A["face"][1] + DY, 2),
        round(A["face"][2] + DX, 2),
        round(A["face"][3] + DY, 2),
    ]
    A["neck_y"] = round(A["neck_y"] + DY, 2)
    A["top_y"] = round(A["top_y"] + DY, 2)
    A["bottom_y"] = bottom_y
    A["hair_root_y"] = round(A["hair_root_y"] + DY, 2)
    A["eyes"] = [
        [round(e[0] + DX, 2), round(e[1] + DY, 2), round(e[2] + DX, 2), round(e[3] + DY, 2)]
        for e in A["eyes"]
    ]
    A["brows"] = [
        [round(b[0] + DX, 2), round(b[1] + DY, 2), round(b[2] + DX, 2), round(b[3] + DY, 2)]
        for b in A["brows"]
    ]
    for bl in A.get("brow_lines", []):
        bl["x"] = [round(v + DX, 2) for v in bl["x"]]
        bl["bottom"] = [round(v + DY, 2) for v in bl["bottom"]]
        bl["lid"] = [round(v + DY, 2) for v in bl["lid"]]
    A["jaw"]["top"] = round(A["jaw"]["top"] + DY, 2)
    A["jaw"]["chin"] = round(A["jaw"]["chin"] + DY, 2)
    A["chest"]["cx"] = round(A["chest"]["cx"] + DX, 2)
    A["chest"]["cy"] = round(A["chest"]["cy"] + DY, 2)
    A["hair_bottom_y"] = 1390
    A["frame"] = [DX, -40, DX + 1024, 1496]
    A["body"] = {
        "neck": [666.5, 650.0, 1.0],
        "shoulder_r": [460.0, 740.0, 0.9],
        "elbow_r": [375.0, 1080.0, 0.85],
        "wrist_r": [280.0, 1410.0, 0.85],
        "shoulder_l": [875.0, 740.0, 0.9],
        "elbow_l": [960.0, 1080.0, 0.85],
        "wrist_l": [1055.0, 1410.0, 0.85],
        "hip_r": [530.0, 1360.0, 0.85],
        "knee_r": [585.0, 2120.0, 0.85],
        "ankle_r": [596.0, 2650.0, 0.9],
        "hip_l": [810.0, 1360.0, 0.85],
        "knee_l": [780.0, 2120.0, 0.85],
        "ankle_l": [770.0, 2650.0, 0.9],
        "conf": 0.88,
        "ground_y": bottom_y,
        "hem_y": 2380,
        "hem_x": [100, 1244],
    }

    new_layers = []
    for l in nm["layers"]:
        l2 = dict(l)
        if l2["id"] == "body":
            l2["texture"] = "textures/body.webp"
            l2["x"], l2["y"], l2["w"], l2["h"] = bx0, by0, bw, bh
        else:
            l2["x"] = int(l2["x"] + DX)
            l2["y"] = int(l2["y"] + DY)
            if "pivot" in l2:
                l2["pivot"] = [round(l2["pivot"][0] + DX, 4), round(l2["pivot"][1] + DY, 4)]
        new_layers.append(l2)
    nm["layers"] = new_layers

    # Closed lids draw after the expression patches. An expression's own eyes would otherwise stay open through a
    # blink: the smitten patch's heart iris floated over a closed eye while the other eye blinked normally. Keep the
    # lids under the hair and brows, but move them behind the last expr layer so a blink covers expression eyes too.
    lids = [l for l in nm["layers"] if str(l.get("role", "")).startswith("lid_")]
    last_expr = max((i for i, l in enumerate(nm["layers"]) if l.get("role") == "expr"), default=-1)
    if lids and last_expr >= 0:
        nm["layers"] = [l for l in nm["layers"] if l not in lids]
        nm["layers"][last_expr + 1:last_expr + 1] = lids

    (DST / "model.json").write_text(json.dumps(nm, ensure_ascii=False, indent=1), encoding="utf-8")

    comp = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for l in nm["layers"]:
        if l["id"].startswith("expr_") or l["id"].endswith("_closed"):
            continue
        comp.alpha_composite(Image.open(DST / l["texture"]).convert("RGBA"), (l["x"], l["y"]))

    cover = make_cover_512x1024(comp)
    cover.save(DST / "cover.webp", format="WEBP", quality=85, method=6)
    cov_bytes = (DST / "cover.webp").read_bytes()
    assert cov_bytes[8:16] == b"WEBPVP8X" and len(cov_bytes) < 120_000, f"Invalid cover.webp: {len(cov_bytes)} bytes"
    print(f"p01full rebuilt cleanly: {len(nm['layers'])} layers, cover={cover.size} ({len(cov_bytes)} bytes)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--lower", type=Path, default=None, help="Optional upscaled full-body image path")
    args = ap.parse_args()
    rebuild(args.lower)
