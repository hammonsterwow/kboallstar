"""Reproduce paired STATIZ analysis; run from any directory.
Dependencies: numpy, pandas, scipy, matplotlib.
"""
from pathlib import Path
import numpy as np
import pandas as pd
from scipy import stats
import matplotlib.pyplot as plt

ROOT = Path(__file__).resolve().parents[1]
CSV = ROOT / "data/processed/statiz_reversal_player_performance_comparison_2016_2026.csv"
df = pd.read_csv(CSV)
assert len(df) == 30
assert not df.duplicated(["year", "league", "position", "slot"]).any()
assert len(pd.concat([df[["year","fan_only_player"]].rename(columns={"fan_only_player":"player"}),df[["year","actual_70_30_player"]].rename(columns={"actual_70_30_player":"player"})]).drop_duplicates()) == 60
cols = ["delta_wpa","delta_re24"]
for metric in ["wpa","re24"]:
    assert np.allclose(df[f"delta_{metric}"], df[f"actual_{metric}_through_may"] - df[f"fan_{metric}_through_may"])
    print(metric, "fan and actual means", df[[f"fan_{metric}_through_may",f"actual_{metric}_through_may"]].mean().to_dict())
annual = df.groupby("year")[cols].agg(["size","sum","mean"])
print(annual.to_string())
pitcher = df.position.isin(["SP","RP","CP"])
groups = {"all":df, "batters":df[~pitcher], "pitchers":df[pitcher],
          "exclude_2026":df[df.year != 2026], "exclude_2024":df[df.year != 2024],
          "equal_year_weight":df.groupby("year")[cols].mean(),
          "exclude_2024_2026":df[~df.year.isin([2024,2026])]}
for label, group in groups.items():
    print("\n", label)
    for col in cols:
        x = group[col].to_numpy()
        t = stats.ttest_1samp(x, 0)
        nonzero = x[x != 0]
        print(col, dict(n=len(x), positive=int((x>0).sum()), total=x.sum(),
            mean=x.mean(), median=np.median(x), sd=x.std(ddof=1),
            t=t.statistic, df=len(x)-1, p=t.pvalue, ci=t.confidence_interval(),
            wilcoxon_p=stats.wilcoxon(x).pvalue,
            sign_p=stats.binomtest(int((nonzero>0).sum()),len(nonzero)).pvalue,
            bonferroni_p=min(1,2*t.pvalue)))
w,r = df.delta_wpa,df.delta_re24
print("quadrants", dict(both_up=int(((w>0)&(r>0)).sum()),wpa_only=int(((w>0)&(r<0)).sum()),re24_only=int(((w<0)&(r>0)).sum()),both_down=int(((w<0)&(r<0)).sum())))
print("Welch between roles",stats.ttest_ind(df.loc[~pitcher,cols],df.loc[pitcher,cols],equal_var=False))
# Figures for the paper (optional output).
out=ROOT/"outputs"/"statiz_reversal_performance"
out.mkdir(parents=True,exist_ok=True)
for col in cols:
    fig, ax=plt.subplots()
    df.groupby("year")[col].mean().plot.bar(ax=ax)
    ax.axhline(0,linewidth=1)
    ax.set_ylabel("Mean "+col)
    fig.tight_layout()
    fig.savefig(out/(col+"_annual.png"),dpi=200)
    plt.close(fig)
fig,ax=plt.subplots()
ax.scatter(w,r)
ax.axhline(0); ax.axvline(0)
ax.set(xlabel="Delta WPA",ylabel="Delta RE24")
fig.tight_layout(); fig.savefig(out/"paired_scatter.png",dpi=200); plt.close(fig)
for metric in ["wpa","re24"]:
    fig,ax=plt.subplots()
    means=df[[f"fan_{metric}_through_may",f"actual_{metric}_through_may"]].mean()
    ax.bar(["Fan only","70:30"],means)
    ax.set_ylabel(metric.upper()); fig.tight_layout()
    fig.savefig(out/(metric+"_means.png"),dpi=200); plt.close(fig)
