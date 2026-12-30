# Model experiments

Training code and reports for two models that were tried for reading financial statements:

- **FinBERT classifier** (`train_classifier.py`): labels a line of text as revenue, expense, profit or other.
- **LayoutLMv3** (`train_layoutlm.py`): labels the words of a scanned statement using their position.

The app does not use them. The training data is mostly generated, so the high scores in `training_reports/`
say little about real statements, and the weights are too large for this repository. The app reads statements
with `backend/app/services/statement_reader.py` instead.

```bash
pip install torch transformers datasets accelerate scikit-learn pandas pillow
cd research
python train_classifier.py
python train_layoutlm.py
```
