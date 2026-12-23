"""Machine translation helpers (no model needed)."""
from tracker import translate


def test_detokenize_and_clean():
    assert translate.detokenize(["▁FC", "▁Football", "▁World", "▁-", "▁Next"]) == "FC Football World - Next"
    assert translate.clean("保卫萝卜", "▁Guard the▁carrots.", "name") == "Guard the carrots"
    assert translate.clean("炮击达人", "♪ The shelling ♪", "name") == "The shelling"
    assert translate.clean("x", "It works. Really.", "description") == "It works. Really."
    assert translate.clean("王者荣耀", "王者荣耀", "name") is None      # untranslated echo
    assert translate.clean("x", "  ", "name") is None


def test_run_stores_cleaned_results():
    calls = []

    class Store:
        def rpc(self, name, payload):
            calls.append((name, payload))
            return [{"kind": "name", "text": "保卫萝卜"}, {"kind": "label", "text": "二次元"}] if name == "translation_queue" else {}

    class Engine:
        name = "fake"
        def translate(self, texts):
            return ["Guard the carrots.", "二次元"]

    res = translate.run(Store(), Engine())
    assert res["stored"] == 1 and res["rejected_output"] == 1
    stored = [c for c in calls if c[0] == "store_translations"]
    assert stored[-1][1]["rows"] == [{"src_text": "保卫萝卜", "tgt_text": "Guard the carrots", "kind": "name"}]
    assert calls[-1][0] == "refresh_dashboard_cache"          # dashboard names rebuilt after storing
