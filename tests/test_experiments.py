from __future__ import annotations

import base64
import csv
import json
from pathlib import Path
from typing import Any

import pytest

from experiments import notebook_attach_figures, run_benchmark

FIGURES = [
    "h1_cau_hinh_top95.png",
    "h2_so_o_cho_san.png",
    "h3_nut_va_thoi_gian.png",
    "h4_local_search.png",
]


@pytest.fixture(scope="module")
def quick_results(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("results")
    run_benchmark.main(["--quick", "--out", str(out)])
    return out


def _rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as handle:
        return list(csv.DictReader(handle))


def test_quick_benchmark_runs_all_24_configurations(quick_results: Path) -> None:
    rows = _rows(quick_results / "backtracking_runs.csv")
    assert len({row["label"] for row in rows}) == 24
    assert len(rows) == 24 * (7 + 2)


def test_quick_benchmark_runs_every_local_method(quick_results: Path) -> None:
    rows = _rows(quick_results / "local_runs.csv")
    assert {row["method"] for row in rows} == {"mc_cell", "mc_box", "sa"}
    assert len(rows) == 3 * (7 + 1)


def test_budget_is_recorded_for_reproducibility(quick_results: Path) -> None:
    env = json.loads((quick_results / "env.json").read_text(encoding="utf-8"))
    assert (env["mode"], env["config"]["max_nodes"]) == ("quick", 5_000)


def test_figures_and_tables_are_written(quick_results: Path) -> None:
    assert all((quick_results / "figures" / name).stat().st_size > 10_000 for name in FIGURES)
    tables = (quick_results / "tables.md").read_text(encoding="utf-8")
    assert "| MAC+MRV |" in tables
    assert "## Tìm kiếm quay lui trên top95" in tables


def test_figure_cells_are_filled_with_data_uri_images() -> None:
    """Colab không đọc attachment của cell, nên ảnh phải nằm ngay trong Markdown dạng data URI."""
    image = notebook_attach_figures.notebook_find_image("so_sanh_mac_fc.jpg")
    figure_cell = {
        "cell_type": "markdown",
        "metadata": {"figure": "so_sanh_mac_fc.jpg", "alt": "Hình 1"},
        "source": ["ảnh cũ"],
        "attachments": {"so_sanh_mac_fc.jpg": {}},
    }
    text_cell = {"cell_type": "markdown", "metadata": {}, "source": ["chữ thường"]}
    notebook: dict[str, Any] = {"cells": [figure_cell, text_cell]}

    embedded = notebook_attach_figures.notebook_embed(notebook)

    prefix = "![Hình 1](data:image/jpeg;base64,"
    source = "".join(figure_cell["source"])
    assert embedded == ["so_sanh_mac_fc.jpg"]
    assert source.startswith(prefix)
    assert source.endswith(")")
    assert base64.b64decode(source[len(prefix) : -1]) == image.read_bytes()
    assert "attachments" not in figure_cell
    assert text_cell["source"] == ["chữ thường"]
