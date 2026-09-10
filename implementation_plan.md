# PINFORM Implementation Plan

## 1. Development Strategy

PINFORM은 최종 476핀 구조를 처음부터 제작하지 않고, 핵심적인 불확실성을 소규모 prototype에서 단계적으로 검증한 후 전체 시스템으로 확장한다.

전체 개발은 다음 순서로 진행한다.

**인체 관점 검토 → 핵심 구조 prototype → mechanism 비교 → 완충층 검증 → 대규모 prototype → 사용자 평가**

---

# 2. Phase 1 — Human-centered Feasibility

### Objective

PINFORM에서 사용자가 설정한 지지 형상을 고정하고 유지하는 것이 실제 사용 관점에서 필요한지 검토한다.

### Tasks

* [ ] 수면 중 지지 형상 유지의 필요성 조사
* [ ] 형상 고정의 장점 및 단점 조사
* [ ] 사용자별 지지 형상 차이 조사
* [ ] 인체 관점에서 고려해야 할 설계 기준 정리
* [ ] 압력 분포 평가 기준 설정
* [ ] 사용자 평가 기준 설정

### Output

* Human-centered design requirements
* Evaluation criteria

---

# 3. Phase 2 — 1×1 Prototype

### Objective

핀 하나를 기준으로 핵심적인 기계 구조의 작동 가능성을 검증한다.

### Tasks

#### Pin

* [ ] Pin outer diameter 검증
* [ ] Pin length 검증
* [ ] Maximum stroke 검증
* [ ] External thread geometry 검증
* [ ] Internal hole geometry 검증

#### Center Rod

* [ ] Center rod alignment 검증
* [ ] Center rod height 검증
* [ ] 내부 저항 구조 구현
* [ ] 핀 이동력 측정

#### Locking

* [ ] D-hole 방식 prototype
* [ ] Half-nut 방식 prototype
* [ ] Elastic locking 방식 prototype
* [ ] 각 방식의 체결력 비교

### Evaluation

* Pin movement
* Required force
* Locking force
* Repeatability
* Manufacturing feasibility

---

# 4. Phase 3 — 4×4 Prototype

### Objective

1×1에서 확인한 구조가 여러 개의 핀으로 확장되었을 때도 정상적으로 작동하는지 검증한다.

### Tasks

* [ ] 4×4 구조 제작
* [ ] Pin-to-pin interference 확인
* [ ] Center rod alignment 확인
* [ ] 여러 핀의 독립적인 이동 확인
* [ ] Locking plate 작동 확인
* [ ] 여러 핀의 동시 고정 가능성 확인
* [ ] 제작 공차 영향 확인

### Evaluation

| Criterion         | Evaluation      |
| ----------------- | --------------- |
| Pin mobility      | 핀의 독립적 이동 가능 여부 |
| Alignment         | 수직 정렬 유지        |
| Locking           | 핀 위치 고정 성능      |
| Repeatability     | 반복 작동 후 성능      |
| Manufacturability | 제작 및 조립 난이도     |

---

# 5. Phase 4 — Mechanism Selection

## 5.1 Locking Mechanism

후보:

1. D-hole based locking
2. Threaded half-nut
3. Elastic locking

### Evaluation Criteria

* [ ] Locking force
* [ ] Pin mobility
* [ ] Simultaneous locking
* [ ] Alignment requirement
* [ ] Manufacturing complexity
* [ ] Repeated use durability

---

## 5.2 Internal Resistance Mechanism

후보:

1. Continuous friction
2. Discrete engagement

### Evaluation Criteria

* [ ] Required movement force
* [ ] Position stability
* [ ] Fine adjustment
* [ ] Shape reproducibility
* [ ] Reset convenience
* [ ] Manufacturing complexity

---

# 6. Phase 5 — Cushioning Layer

### Objective

개별 핀으로 구성된 지지 구조가 실제 사용에서 충분히 연속적인 지지면을 제공할 수 있는지 확인한다.

### Tasks

* [ ] Foam material candidates 조사
* [ ] Foam thickness candidates 선정
* [ ] Pin structure + foam prototype 제작
* [ ] 압력 분포 비교
* [ ] Contact area 비교
* [ ] 사용감 평가

### Key Question

> 개별 핀의 형상 제어 능력을 유지하면서 사용자가 느끼는 지지를 충분히 연속적으로 만들 수 있는가?

---

# 7. Phase 6 — Full-scale Prototype

### Target

**17 × 28 = 476 pins**

### Tasks

* [ ] 전체 pin array 설계
* [ ] 구조 모듈화 검토
* [ ] Pin interference 검증
* [ ] Locking plate deformation 검증
* [ ] Manufacturing tolerance 분석
* [ ] Overall stiffness 검증
* [ ] 조립 방법 검토
* [ ] 제작 시간 및 비용 검토

### Modular Design

476핀을 하나의 구조로 제작하는 대신 여러 개의 모듈로 분리하는 방안을 함께 검토한다.

---

# 8. Phase 7 — Mechanical Validation

최종 prototype의 기계적 성능을 평가한다.

### Metrics

* Pin movement force
* Pin displacement
* Pin-to-pin variation
* Locking force
* Position retention
* Shape reproducibility
* Reset repeatability

### Tests

* [ ] Single pin test
* [ ] Multiple pin test
* [ ] Repeated locking/unlocking test
* [ ] Repeated shape generation/reset test
* [ ] Load test

---

# 9. Phase 8 — Support Performance

압력 측정 시스템을 이용하여 PINFORM의 지지 성능을 평가한다.

### Metrics

* Contact area
* Pressure distribution
* Local pressure concentration
* Shape conformity

### Tests

* [ ] Baseline condition 측정
* [ ] PINFORM 측정
* [ ] Foam 적용 전후 비교
* [ ] 다양한 설정 형상 비교

---

# 10. Phase 9 — Usability Evaluation

사용자가 PINFORM을 실제로 사용하는 과정을 평가한다.

### Evaluation Process

**Shape Generation → Fine Adjustment → Locking → Reset**

### Metrics

* [ ] Shape generation time
* [ ] Adjustment time
* [ ] Locking time
* [ ] Reset time
* [ ] Operation difficulty
* [ ] User satisfaction

---

# 11. Phase 10 — Final Evaluation

최종적으로 PINFORM이 다음 세 가지 목표를 달성했는지 평가한다.

### 1. Customization

사용자가 자신의 필요에 맞는 지지 형상을 생성하고 조정할 수 있는가?

### 2. Stability

설정된 형상이 사용 중 충분히 유지되는가?

### 3. Usability

형상 생성부터 조정, 고정, 재설정까지의 과정이 실제 사용 가능한 수준으로 편리한가?

---

# 12. Decision Gates

각 단계에서 다음 단계로 넘어가기 전에 핵심 조건을 확인한다.

```text
Human-centered feasibility
          ↓
       1×1 test
          ↓
  ┌── 핵심 구조 작동? ──┐
  │                     │
 NO                    YES
  │                     │
Redesign              4×4 test
                        ↓
              Mechanism comparison
                        ↓
                 Final mechanism
                        ↓
                 Cushioning test
                        ↓
               Full-scale 476 pins
                        ↓
             Mechanical validation
                        ↓
                User evaluation
```

핵심 구조가 충분히 검증되지 않은 경우 대규모 prototype으로 진행하지 않고 해당 단계의 설계를 수정한다.
