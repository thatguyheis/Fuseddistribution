import os
import sys
import unittest
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'video/scripts'))
from tts_settings import nano_generation_settings, sampling_seed, standard_generation_settings

class NanoSettingsTests(unittest.TestCase):
    def test_reviewed_baseline_and_unsupported_controls(self):
        s = nano_generation_settings({})
        self.assertEqual((s['temperature'], s['top_p'], s['top_k'], s['repetition_penalty']), (.8, .95, 1000, 1.2))
        self.assertEqual((s['cfg_weight'], s['exaggeration'], s['min_p']), (0, 0, 0))

    def test_per_segment_seed_gives_repeatable_chunk_seeds(self):
        self.assertEqual(sampling_seed(1337, 0), 1337)
        self.assertEqual(sampling_seed(1337, 1), 1338)
        self.assertEqual(sampling_seed(2**32 - 1, 1), 0)
        for seed in [-1, True, 1.5, 2**32, {}, {"seed": 1337}]:
            with self.subTest(seed=seed), self.assertRaises(ValueError):
                sampling_seed(seed, 0)
        for chunk in [-1, True, 1.5]:
            with self.subTest(chunk=chunk), self.assertRaises(ValueError):
                sampling_seed(1337, chunk)

    def test_nano_uses_its_own_settings(self):
        config = {"generation": {"temperature": 0.7}, "nanoGeneration": {"top_k": 42}}
        self.assertEqual(nano_generation_settings(config)["top_k"], 42)
        self.assertEqual(nano_generation_settings(config)["temperature"], 0.8)

    def test_rejects_invalid_or_ignored_tuning(self):
        for settings in [{'temperature': 0}, {'top_p': 1.2}, {'top_k': 1.2}, {'top_k': True}, {'repetition_penalty': .5}, {'temperature': float('nan')}, {'cfg_weight': .5}]:
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                nano_generation_settings({'nanoGeneration': settings})


@patch.dict(os.environ, clear=True)
class StandardSettingsTests(unittest.TestCase):
    def test_production_settings_and_overrides(self):
        self.assertEqual(standard_generation_settings({}), {
            "exaggeration": 0.75, "cfg_weight": 0.3, "temperature": 0.8,
            "min_p": 0.05, "top_p": 1.0, "repetition_penalty": 1.2,
        })
        config = {"generation": {"topP": 0.9, "temperature": 0.6}}
        self.assertEqual(standard_generation_settings(config)["top_p"], 0.9)
        os.environ["CHATTERBOX_TTS_TEMPERATURE"] = "0.85"
        self.assertEqual(standard_generation_settings(config)["temperature"], 0.85)

    def test_rejects_invalid_standard_controls(self):
        for values in ({"temperature": 0}, {"topP": 1.2}, {"minP": -1}, {"top_k": 42},
                       {"repetitionPenalty": 0.5}, {"temperature": float("nan")},
                       {"cfgWeight": 0.5, "exaggeration": 0.75}, {"temperature": True}):
            with self.subTest(values=values), self.assertRaises(ValueError):
                standard_generation_settings({"generation": values})

if __name__ == '__main__':
    unittest.main()
