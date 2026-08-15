# DeepSeek 系列论文深度学习总结

> **撰写日期**：2026年6月1日
> 
> 本文基于 DeepSeek-AI 团队在 arXiv 上公开发表的主要论文
> 从架构创新、训练方法、推理能力、代码智能、数学推理和
> 形式化证明等多个维度进行系统性梳理与学习总结。

---

## 目录

1. 引言
2. 核心架构创新
3. 旗舰模型的演进
4. 推理能力的革命
5. 代码智能的突破
6. 数学推理的深耕
7. 形式化定理证明
8. 综合分析与展望
9. 结语

---

## 一、引言

DeepSeek（深度求索）是中国 AI 公司深度求索推出的大语言模型系列。
自 2024 年初以来，DeepSeek 团队陆续发表了多篇具有重大影响力的技术论文，
涵盖 MoE 架构设计、强化学习推理、数学推理、代码生成、形式化定理证明等前沿方向。
其中，DeepSeek-R1 论文被 **Nature** 正刊接收发表
（2025 年，第 645 卷，第 633-638 页），
标志着中国 AI 研究在基础理论创新方面达到了国际顶尖水平。

截至 2026 年 6 月，DeepSeek-AI 团队在 arXiv 上共发布了 6 篇以 "DeepSeek-AI" 为署名的官方论文，
以及多篇以团队成员为署名作者的相关论文。
本文将对其中最核心的 10 篇论文进行系统性的学习总结。

## 二、核心架构创新：从 MoE 到 Sparse Attention

### 2.1 DeepSeekMoE：迈向终极专家专业化（2024年1月）

论文《DeepSeekMoE: Towards Ultimate Expert Specialization
in Mixture-of-Experts Language Models》（arXiv:2401.06066）
是 DeepSeek 系列的基础性工作，由 Damai Dai、Chengqi Deng 等 17 位作者完成。

传统的 MoE 架构（如 GShard）采用 Top-K 路由策略，
即从 N 个专家中选择 K 个激活。
这种方式存在专家专业化不足的问题——
各个专家学到的知识可能高度重叠，未能实现真正的分工协作。

DeepSeekMoE 提出两个关键创新策略：

**(1) 细粒度专家分割（Fine-Grained Expert Segmentation）**：
将原本的 N 个专家细分为 mN 个更小的专家，同时激活 mK 个。
这使得模型能够更加灵活地组合激活的专家，
每个专家可以聚焦于更细粒度的知识领域。

**(2) 共享专家隔离（Shared Expert Isolation）**：
从路由专家中隔离出 Ks 个共享专家，专门用于捕获所有输入共有的知识。
这有效减少了路由专家之间的冗余，
让每个路由专家可以更加专注于差异化、专业化的知识。

实验结果表明，DeepSeekMoE 2B 模型在性能上超越了参数规模大 1.5 倍的 GShard 2.9B 模型。
当扩展到 16B 参数时，仅需约 40% 的计算量即可达到 LLaMA2 7B 的性能。
进一步扩展到 145B 参数后，使用仅 28.5% 的计算量就能与 DeepSeek 67B 媲美。

> **学习启示**：核心贡献在于重新思考了 MoE 架构中"专家"的定义和分工方式。
> 细粒度分割 + 共享专家的组合，本质上是一种"分治 + 共享"的策略——
> 让一部分专家负责通用知识，其余专家专注于特定模式，从而最大化参数效率。

### 2.2 DeepSeek-V2：经济高效的 MoE 语言模型（2024年5月）

论文《DeepSeek-V2: A Strong, Economical, and Efficient
Mixture-of-Experts Language Model》（arXiv:2405.04434）
是 DeepSeek 系列的第一代旗舰模型。

DeepSeek-V2 拥有 236B 总参数，每次 token 激活 21B 参数，支持 128K 上下文长度。
其关键创新是 **Multi-head Latent Attention（MLA）** 机制。

**MLA 的核心思想**：传统的多头注意力（MHA）需要缓存完整的 Key-Value（KV）对来加速推理，
这在大规模部署时内存开销巨大。
MLA 通过将 KV 缓存压缩到一个低维的潜在向量（latent vector）中，显著降低了缓存大小。
论文报告，相比 DeepSeek 67B，DeepSeek-V2 将 KV 缓存减少了 **93.3%**，
最大生成吞吐量提升了 **5.76 倍**。

此外，训练成本降低了 42.5%。
这证明了 MoE + MLA 的组合是一种"强、经济、高效"的架构方案。

> **学习启示**：MLA 是推理优化的杰作。
> "用更小的数据结构表示注意力状态"的思路对其他模型架构的设计具有重要借鉴意义。

## 三、旗舰模型的演进：DeepSeek-V3 到 V3.2

### 3.1 DeepSeek-V3：671B MoE 的稳定训练突破（2024年12月）

论文《DeepSeek-V3 Technical Report》（arXiv:2412.19437）
标志着 DeepSeek 系列的一次重大飞跃。

DeepSeek-V3 拥有 **671B 总参数**，每次 token 激活 **37B 参数**。
它在 DeepSeek-V2 的 MLA 和 DeepSeekMoE 架构基础上，引入了两个关键创新：

**(1) 无辅助损失负载均衡策略（Auxiliary-Loss-Free Load Balancing）**：
传统 MoE 训练需要添加辅助损失来鼓励专家负载均衡，但这会干扰主任务的学习。
DeepSeek-V3 提出了一种无需辅助损失的动态偏置调整机制，
在保持专家负载均衡的同时不影响模型质量。

**(2) 多 token 预测训练目标（Multi-Token Prediction, MTP）**：
传统的语言模型训练每次只预测下一个 token，
而 MTP 让模型同时预测未来多个位置的 token。
这不仅提高了训练效率，还能促使模型学习更长距离的依赖关系。

在训练效率方面，DeepSeek-V3 的完整训练仅需 **278.8 万 H800 GPU 小时**，
并且整个训练过程极其稳定——没有任何不可恢复的 loss 尖峰，无需任何回滚操作。
这一稳定性在大规模模型训练中实属罕见。

在性能方面，DeepSeek-V3 超越了所有开源模型，
并与 GPT-4、Claude 3.5 等顶级闭源模型相当。

> **学习启示**：DeepSeek-V3 最令人印象深刻的是其训练稳定性。
> 在大规模分布式训练中，"loss 尖峰"几乎是家常便饭，
> 而 DeepSeek-V3 能做到零回滚，
> 说明其底层基础设施、数据 pipeline 和训练算法都经过了精心的工程打磨。
> 这是"工程能力也是核心竞争力"的最佳注解。

### 3.2 DeepSeek-V3.2：超越 GPT-5 的开放模型（2025年12月）

论文《DeepSeek-V3.2: Pushing the Frontier of Open Large Language Models》
（arXiv:2512.02556）是 DeepSeek 系列的最新旗舰。

这是目前（截至 2026 年 6 月）DeepSeek 团队最新发表的论文，
代表了开放语言模型的最高水平。其三大技术突破如下：

**(1) DeepSeek Sparse Attention（DSA）**：
一种高效的稀疏注意力机制，在长上下文场景中大幅降低计算复杂度。
DSA 的思路是让注意力矩阵的计算从密集 O(n²) 变为稀疏的 O(n log n)，
使得处理 128K+ 长序列成为实用可能。

**(2) 可扩展强化学习框架**：
通过实施鲁棒的强化学习协议并扩展后训练计算量，
DeepSeek-V3.2 达到了与 GPT-5 相当的性能。
其高计算量变体 **DeepSeek-V3.2-Speciale** 更是超越了 GPT-5，
推理能力与 Gemini 3.0 Pro 持平。

最令人震撼的是，DeepSeek-V3.2-Speciale 在
**2025 年国际数学奥林匹克竞赛（IMO）** 和
**国际信息学奥林匹克竞赛（IOI）** 中都获得了金牌级别的表现。
这意味着 AI 在数学推理和算法竞赛方面已经达到了人类顶尖选手的水平。

**(3) 大规模 Agent 任务合成管道**：
为了将推理能力整合到工具使用场景中，
团队开发了一种新型合成管道，可以系统性地大规模生成训练数据。
这使得 agentic 后训练变得可扩展，
在复杂的交互环境中大幅提升了泛化能力和指令遵循的鲁棒性。

> **学习启示**：DeepSeek-V3.2 的关键词是"融合"——
> 将高效的稀疏注意力（DSA）、强化学习（RL）和 agentic 数据合成融为一体。
> IMO 金牌的成就标志着一个里程碑：AI 正在从"语言理解"走向"真正的智能推理"。

## 四、推理能力的革命：DeepSeek-R1

### 4.1 纯强化学习激发推理能力（2025年1月）

论文《DeepSeek-R1: Incentivizing Reasoning Capability in LLMs
via Reinforcement Learning》（arXiv:2501.12948）
是 2025 年最具影响力的大模型论文之一，被 **Nature** 正刊接收发表。

**核心问题**：传统上，LLM 的推理能力依赖于大量人工标注的思维链数据。
但人工标注成本高昂且难以扩展，
更重要的是，人类的推理模式可能限制了模型的创造性思维。

**核心发现**：DeepSeek-R1 证明，
**仅通过纯强化学习（Pure RL），无需任何人工标注的推理轨迹，
就可以激发出 LLM 的高级推理能力**。
模型在 RL 训练过程中涌现出了以下高级推理模式：

- **自我反省（Self-Reflection）**：模型学会在推理过程中回退、质疑先前步骤，并修正错误。
- **验证（Verification）**：模型学会检查自己的推理结果是否合理。
- **动态策略调整**：模型能够根据问题的特点自适应地选择推理策略。

在数学、编程竞赛和 STEM 领域的可验证任务上，
DeepSeek-R1 超越了通过人工演示进行监督学习的模型。

### 4.2 推理蒸馏

DeepSeek-R1 的另一个重要贡献是 **推理蒸馏（Reasoning Distillation）**。
论文发现，大模型中涌现出的推理模式可以系统地用于增强小模型的推理能力。
通过蒸馏，即使是 8B 级别的小模型也能展现出强大的推理能力，
这为在资源受限场景下部署推理模型提供了可行路径。

### 4.3 后续研究分析

DeepSeek-R1 发布后，学术界涌现了大量分析论文（如 arXiv:2504.07128）。
这些研究发现：

- DeepSeek-R1 存在一个"最佳推理长度甜蜜点"——过多的推理步骤反而会损害模型性能。
- 模型倾向于在已探索的问题表述上持续"反刍"（ruminate），阻碍进一步探索。
- 与非推理版本相比，DeepSeek-R1 存在更强的安全漏洞，
  这可能是因为长推理链给对抗攻击提供了更多入口。

> **学习启示**：DeepSeek-R1 的最大价值在于挑战了
> "推理能力必须通过人类示范来教授"的假设。
> 它证明了 RL 可以催生出超越人类演示的推理策略——
> AI 可能学会人类不会教的推理方式。
> 但安全性问题也提醒我们，更强的能力往往伴随着更大的风险。

## 五、代码智能的突破：DeepSeek-Coder-V2

论文《DeepSeek-Coder-V2: Breaking the Barrier of Closed-Source Models
in Code Intelligence》（arXiv:2406.11931）
展示了 DeepSeek 在代码生成领域的突破。

DeepSeek-Coder-V2 基于 DeepSeek-V2 的中间检查点，
额外使用 6 万亿 token 进行继续预训练。其核心亮点包括：

- **支持 338 种编程语言**（相比 V1 的 86 种大幅扩展）
- **上下文长度从 16K 扩展到 128K**
- 在编码和数学基准测试中，
  性能超越 GPT-4 Turbo、Claude 3 Opus、Gemini 1.5 Pro 等闭源模型

这标志着开源代码模型首次全面超越顶级闭源模型。

> **学习启示**：DeepSeek-Coder-V2 的成功说明，
> 在代码智能领域，**数据量 + 模型架构**的双重优势
> 可以弥补与闭源模型之间的差距。
> 128K 上下文对于处理大型代码库至关重要，
> 而 338 种语言的支持使得该模型适用于几乎任何编程场景。

## 六、数学推理的深耕：DeepSeekMath

论文《DeepSeekMath: Pushing the Limits of Mathematical Reasoning
in Open Language Models》（arXiv:2402.03300）
由 Zhihong Shao 等 11 位作者完成。

DeepSeekMath 7B 基于 DeepSeek-Coder-Base-v1.5 7B，
使用 120B 数学相关 token 继续预训练。
其在竞赛级 MATH 基准上取得了 **51.7%** 的得分，
接近 Gemini-Ultra 和 GPT-4 的水平。
使用 64 样本自一致性（Self-Consistency）后，得分提升至 60.9%。

该论文的重要贡献是提出了 **GRPO（Group Relative Policy Optimization）**：

GRPO 是 PPO（近端策略优化）的一种变体。
传统的 PPO 需要同时维护策略模型和价值模型（critic），
而 GRPO 通过使用组内奖励的相对值来替代价值函数，
大幅降低了内存占用。
这使 GRPO 成为一种更轻量级的强化学习算法，
特别适合数学推理等奖励可以自动验证的领域。

GRPO 后来也被用于 DeepSeek-R1 的训练流程中，证明了其广泛的适用性。

> **学习启示**：GRPO 是"以巧取胜"的典范——
> 不依赖更复杂的模型或更多的计算资源，
> 而是通过算法创新实现效率提升。
> 这种"轻量化 RL"的思路对于 RLHF 的普及具有重要意义。

## 七、形式化定理证明：DeepSeek-Prover 系列

形式化定理证明（Formal Theorem Proving）是 AI 最具挑战性的方向之一。
DeepSeek 团队在这个方向发表了三篇连续的工作：

### 7.1 DeepSeek-Prover-V1（2024年5月）

论文《DeepSeek-Prover: Advancing Theorem Proving in LLMs
through Large-Scale Synthetic Data》（arXiv:2405.14333）
解决了定理证明训练数据匮乏的问题。
团队开发了从自然语言问题到 Lean 4 形式化证明的转换管道，
生成了包含 **800 万条**形式化证明语句的大规模合成数据集。

基于 DeepSeekMath 7B 微调后的模型在 miniF2F 测试集上实现了 46.3% 的准确率，
远超 GPT-4 的 23.0%，
并在 FIMO 基准上证明了 5/148 道题（而 GPT-4 一道都没做出）。

### 7.2 DeepSeek-Prover-V1.5（2024年8月）

论文《DeepSeek-Prover-V1.5: Harnessing Proof Assistant Feedback
for Reinforcement Learning and Monte-Carlo Tree Search》
（arXiv:2408.08152）
引入 **RLPAF**（来自证明助手反馈的强化学习）和
**RMaxTS**（一种基于内在奖励驱动的蒙特卡洛树搜索变体）。

RMaxTS 通过探索策略生成多样化的证明路径，
然后利用 Lean 证明助手的即时反馈来优化模型。
在 miniF2F 上达到 63.5%，在 ProofNet 上达到 25.3%。

### 7.3 DeepSeek-Prover-V2（2025年4月）

论文《DeepSeek-Prover-V2: Advancing Formal Mathematical Reasoning
via Reinforcement Learning for Subgoal Decomposition》
（arXiv:2504.21801）是 DeepSeek 在定理证明领域的巅峰之作。

核心创新是 **子目标分解（Subgoal Decomposition）**：
使用 DeepSeek-V3 将复杂问题递归分解为一系列子目标，
然后将已解决子目标的证明合成为 CoT 过程，
为 RL 训练提供冷启动数据。

DeepSeek-Prover-V2-671B 在 miniF2F 测试集上达到 **88.9%** 的通过率，
从 PutnamBench 的 658 道题中解决了 49 道。
还引入了 ProverBench（包含 325 道形式化问题），
其中 15 道选自 AIME 竞赛题目，模型成功解答了 6 道。

> **学习启示**：从 GPT-4 的 23% 到 88.9%，
> AI 在数学定理证明领域的进步速度远超预期。
> 子目标分解的策略本质上类似于"分治法"——
> 将复杂问题拆解为可管理的小问题。

## 八、综合分析与展望

### 8.1 DeepSeek 的技术路线总结

回顾 DeepSeek 系列论文，可以清晰地看到一条技术演进路线：

| 时间 | 论文 | 核心贡献 |
|------|------|----------|
| 2024-01 | DeepSeekMoE | 细粒度专家分割 + 共享专家隔离 |
| 2024-02 | DeepSeekMath | GRPO 算法，数学推理 |
| 2024-05 | DeepSeek-V2 | MLA 注意力，236B MoE |
| 2024-05 | DeepSeek-Prover-V1 | 大规模合成数据定理证明 |
| 2024-06 | DeepSeek-Coder-V2 | 超越闭源的代码模型 |
| 2024-08 | DeepSeek-Prover-V1.5 | RLPAF + MCTS 定理证明 |
| 2024-12 | DeepSeek-V3 | 671B MoE，无辅助损失负载均衡，MTP |
| 2025-01 | DeepSeek-R1 | 纯 RL 激发推理，Nature 发表 |
| 2025-04 | DeepSeek-Prover-V2 | 子目标分解，88.9% miniF2F |
| 2025-12 | DeepSeek-V3.2 | DSA 注意力，超越 GPT-5，IMO 金牌 |

### 8.2 关键创新维度

**架构层面**：从 MoE 到 MLA 到 DSA，
不断追求参数效率和计算效率的平衡。
细粒度专家分割、共享专家隔离、潜在注意力压缩、稀疏注意力——
每一步都是"以更少的资源做更多的事情"。

**训练方法**：从标准 SFT 到 GRPO 到纯 RL 到可扩展 RL 框架。
DeepSeek 展示了 RL 在 LLM 训练中的巨大潜力。

**应用场景**：通用语言到数学推理到代码生成到形式化证明到 Agent 任务。
从 V3.2 的 agentic 任务合成管道可以看出，
DeepSeek 正将推理能力从"静态推理"扩展到"动态工具使用"。

### 8.3 开放科学的意义

DeepSeek 团队的所有模型均为开源发布，
论文中详细披露了技术细节和训练方法。
这种开放性对整个 AI 社区产生了巨大的推动作用：

- DeepSeek-R1 证明了"推理不需要人类标注"，催生了大量后续研究
- DeepSeek-V3 的训练效率数据为其他团队提供了宝贵的基准参考
- DeepSeek-V3.2 超越 GPT-5 证明了开源模型可以比闭源模型更优秀

### 8.4 挑战与展望

尽管 DeepSeek 取得了令人瞩目的成就，但也面临若干挑战：

1. **安全与对齐**：多篇论文指出 DeepSeek-R1 的安全漏洞比 GPT 系列更严重。

2. **推理效率**：DeepSeek-R1 需要生成大量 token 来进行推理，
   在延迟敏感场景下存在性能瓶颈。

3. **形式化推理的实用性**：虽然 Prover-V2 在 benchmark 上表现出色，
   但从 AIME 结果来看，形式化推理的实用性仍有待提升。

4. **边缘部署**：671B 级别的模型难以在边缘设备部署。

## 九、结语

DeepSeek 系列论文代表了当前大语言模型技术的前沿水平。
从架构创新（MoE、MLA、DSA）到训练方法（GRPO、纯 RL 推理），
从应用领域（数学、代码、定理证明）到工程实践（训练稳定性、推理效率），
DeepSeek 团队在每一个维度上都做出了世界级的贡献。

关键启示：

1. **架构设计决定效率上限**：MoE 和注意力机制的创新
   直接影响模型的能力边界和部署成本。
2. **RL 的潜力远超预期**：从 GRPO 到纯 RL，
   RL 正成为提升模型能力的关键驱动力。
3. **数据质量大于数据数量**：DeepSeekMath 仅用 120B token
   就达到了接近 GPT-4 的数学推理水平。
4. **开源的力量**：DeepSeek 的开放性极大地加速了整个领域的研究进展，
   证明了"开放"与"领先"可以共存。

未来，随着 DeepSeek 系列模型的持续演进，
我们有理由期待 AI 在更多复杂推理任务上取得突破，
最终迈向通用人工智能的目标。

---

**参考文献**

1. DeepSeek-AI. DeepSeek-V3.2. arXiv:2512.02556, 2025.
2. DeepSeek-AI. DeepSeek-R1. Nature 645, 633-638, 2025. arXiv:2501.12948.
3. DeepSeek-AI. DeepSeek-V3. arXiv:2412.19437, 2024.
4. DeepSeek-AI. DeepSeek-Coder-V2. arXiv:2406.11931, 2024.
5. DeepSeek-AI. DeepSeek-V2. arXiv:2405.04434, 2024.
6. Shao, Z. et al. DeepSeekMath. arXiv:2402.03300, 2024.
7. Dai, D. et al. DeepSeekMoE. arXiv:2401.06066, 2024.
8. Ren, Z. Z. et al. DeepSeek-Prover-V2. arXiv:2504.21801, 2025.
9. Xin, H. et al. DeepSeek-Prover-V1.5. arXiv:2408.08152, 2024.
10. Xin, H. et al. DeepSeek-Prover. arXiv:2405.14333, 2024.
