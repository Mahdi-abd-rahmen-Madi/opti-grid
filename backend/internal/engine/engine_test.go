package engine

import (
	"testing"

	"github.com/Mahdi-abd-rahmen-Madi/optigrid/backend/internal/model"
)

func TestComputePlanDefaults(t *testing.T) {
	eng := NewEngine("memory")
	plan := eng.ComputePlan(DefaultPlanConfig())

	if plan.Summary.TotalBuildings < 200 {
		t.Fatalf("expected >=200 real BDNB buildings, got %d", plan.Summary.TotalBuildings)
	}
	if plan.Summary.TotalHomesPassed < 10000 {
		t.Fatalf("expected >=10000 real BDNB homes passed, got %d", plan.Summary.TotalHomesPassed)
	}
	if plan.Summary.TotalCapexEur <= 0 || plan.Summary.CostPerHomePassed <= 0 {
		t.Fatalf("expected positive CAPEX and CPHP, got %+v", plan.Summary)
	}
	pboCount := 0
	for _, n := range plan.Nodes {
		if n.Type == model.NodePBO {
			pboCount++
		}
	}
	if len(plan.Cables) != 4+pboCount+plan.Summary.TotalBuildings {
		t.Fatalf("expected %d cables (4 feeder + %d dist + %d drop), got %d", 4+pboCount+plan.Summary.TotalBuildings, pboCount, plan.Summary.TotalBuildings, len(plan.Cables))
	}
}

func TestOpticalBudgetSplitterTradeoff(t *testing.T) {
	b32 := ComputeOpticalBudget(4500, model.PlanConfig{
		GponClass:      "B+",
		SplitterRatio:  "1:32",
		SpliceCount:    6,
		ConnectorCount: 4,
	})
	b64 := ComputeOpticalBudget(4500, model.PlanConfig{
		GponClass:      "B+",
		SplitterRatio:  "1:64",
		SpliceCount:    6,
		ConnectorCount: 4,
	})

	if b64.TotalLoss1310dB <= b32.TotalLoss1310dB {
		t.Fatalf("expected 1:64 loss (%.2f) > 1:32 loss (%.2f)", b64.TotalLoss1310dB, b32.TotalLoss1310dB)
	}
	if b32.Status != model.StatusPass {
		t.Fatalf("expected 1:32 at 4.5km to PASS Class B+, got %s (loss=%.2f)", b32.Status, b32.TotalLoss1310dB)
	}
}

func TestSizeCableRespectsSpareMargin(t *testing.T) {
	if got := SizeCable(20, 20); got != 24 {
		t.Fatalf("expected 24F for 20 active + 20%% spare, got %d", got)
	}
	if got := SizeCable(21, 20); got != 48 {
		t.Fatalf("expected 48F for 21 active + 20%% spare, got %d", got)
	}
}

func TestOTDRFaultBlastRadius(t *testing.T) {
	eng := NewEngine("memory")
	res, err := eng.TraceOTDRFault(model.OTDRTraceRequest{
		CableID:   "CAB-F-03", // Feeder to SRO-92-03 (includes Hôpital Franco-Britannique)
		DistanceM: 420,
		Config:    DefaultPlanConfig(),
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.AffectedHomes == 0 {
		t.Fatalf("expected affected homes > 0 on feeder cut")
	}
	if len(res.AffectedBuildingIDs) == 0 {
		t.Fatalf("expected downstream buildings on SRO-92-03 feeder cut, got 0")
	}
	if len(res.AffectedCriticalSites) == 0 {
		t.Fatalf("expected Tier-1 SLA critical site to be flagged on SRO-92-03 feeder cut")
	}
	if len(res.TraceCurve) < 20 {
		t.Fatalf("expected realistic OTDR trace samples, got %d", len(res.TraceCurve))
	}
}
