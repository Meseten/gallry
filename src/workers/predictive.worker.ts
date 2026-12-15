export interface FeatureVector { id: string; size: number; timeDeltaToPrevious: number; hourOfDay: number; isVideo: number; }
export type SwipeLabel = 'TRASH' | 'KEEP';
interface DatasetEntry { features: number[]; label: SwipeLabel; }

type TreeNode = { index: number; val: number; left: TreeChild; right: TreeChild };
type TreeChild = TreeNode | SwipeLabel;

class DecisionTree {
  public root: TreeChild | null = null;
  private maxDepth = 5;
  private minSamples = 2;

  private calculateGini(groups: DatasetEntry[][], classes: SwipeLabel[]) {
    const total = groups.reduce((sum, g) => sum + g.length, 0);
    let gini = 0;
    for (const group of groups) {
      if (group.length === 0) continue;
      let score = 0;
      for (const cls of classes) {
        const p = group.filter(i => i.label === cls).length / group.length;
        score += p * p;
      }
      gini += (1.0 - score) * (group.length / total);
    }
    return gini;
  }

  private split(index: number, val: number, data: DatasetEntry[]) {
    return { left: data.filter(r => r.features[index] < val), right: data.filter(r => r.features[index] >= val) };
  }

  public train(data: DatasetEntry[]) {
    if (!data.length) return;
    this.root = this.build(data, 1);
  }

  private build(data: DatasetEntry[], depth: number): TreeChild {
    if (depth >= this.maxDepth || data.length <= this.minSamples) return this.toTerminal(data);
    let best = { index: 0, val: 0, score: Infinity, groups: { left: [] as DatasetEntry[], right: [] as DatasetEntry[] } };
    for (let i = 0; i < data[0].features.length; i++) {
      for (const row of data) {
        const groups = this.split(i, row.features[i], data);
        const score = this.calculateGini([groups.left, groups.right], ['TRASH', 'KEEP']);
        if (score < best.score) best = { index: i, val: row.features[i], score, groups };
      }
    }
    if (!best.groups.left.length || !best.groups.right.length) return this.toTerminal(data);
    return { index: best.index, val: best.val, left: this.build(best.groups.left, depth + 1), right: this.build(best.groups.right, depth + 1) };
  }

  private toTerminal(data: DatasetEntry[]): SwipeLabel {
    const trash = data.filter(i => i.label === 'TRASH').length;
    return trash >= data.length / 2 ? 'TRASH' : 'KEEP';
  }

  public predict(features: number[], node: TreeChild | null = this.root): SwipeLabel {
    if (node === null) return 'KEEP';
    if (typeof node === 'string') return node;
    return features[node.index] < node.val ? this.predict(features, node.left) : this.predict(features, node.right);
  }
}

class RandomForest {
  private trees: DecisionTree[] = [];
  private numTrees: number;

  constructor(numTrees = 7) {
    this.numTrees = numTrees;
  }

  public fit(data: DatasetEntry[]) {
    this.trees = [];
    for (let i = 0; i < this.numTrees; i++) {
      const tree = new DecisionTree();
      const sample = Array.from({ length: data.length }, () => data[Math.floor(Math.random() * data.length)]);
      tree.train(sample);
      this.trees.push(tree);
    }
  }

  public predict(features: number[]) {
    if (!this.trees.length) return { prediction: 'KEEP', prob: 0 };
    const votes = this.trees.map(t => t.predict(features));
    const trashCount = votes.filter(v => v === 'TRASH').length;
    return { prediction: trashCount > this.trees.length / 2 ? 'TRASH' : 'KEEP', prob: trashCount / this.trees.length };
  }
}

let memoryDataset: DatasetEntry[] = [];
const forest = new RandomForest(7);

self.onmessage = (e: MessageEvent) => {
  const { type, payload } = e.data;
  if (type === 'INIT') {
    memoryDataset = payload || [];
    if (memoryDataset.length >= 5) forest.fit(memoryDataset);
  } else if (type === 'TRAIN') {
    const { vector, label } = payload;
    memoryDataset.push({ features: [vector.size, vector.timeDeltaToPrevious, vector.hourOfDay, vector.isVideo], label });
    if (memoryDataset.length % 10 === 0) forest.fit(memoryDataset);
    self.postMessage({ type: 'SYNC_DATASET', payload: memoryDataset });
  } else if (type === 'PREDICT') {
    const { vector } = payload;
    const result = forest.predict([vector.size, vector.timeDeltaToPrevious, vector.hourOfDay, vector.isVideo]);
    self.postMessage({ type: 'PREDICTION_RESULT', id: vector.id, ...result });
  }
};
