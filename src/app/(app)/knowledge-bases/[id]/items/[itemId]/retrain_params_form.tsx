'use client';

import { Icon } from '@/components/icons';
import {
  IMAGE_INDEX_HINT,
  IMPORT_DEFAULT_CHUNK_SIZE,
  IMPORT_MAX_CHUNK_SIZE,
  IMPORT_MIN_CHUNK_SIZE,
  type ImportUiParams,
} from '@/lib/ui/kb_import';

interface RetrainParamsFormProps {
  params: ImportUiParams;
  onChange: (updater: (previous: ImportUiParams) => ImportUiParams) => void;
}

/**
 * 重训弹窗参数表单：与导入向导「参数设置」步骤同一套 fgi-* 控件与字段，
 * 由资料 parse_config 回填并可修改（T78）。
 */
export function RetrainParamsForm({ params, onChange }: RetrainParamsFormProps) {
  const setParams = onChange;
  return (
    <div className="fgi-acc-body fgi-process-body">
      <div className="fgi-pgroup">
        <div className="fgi-plabel">处理方式</div>
        <div className="fgi-modegrid">
          <button
            type="button"
            className={`fgi-optcard ${params.trainingType === 'chunk' ? 'on' : ''}`}
            onClick={() => setParams((p) => ({ ...p, trainingType: 'chunk' }))}
          >
            <span className={`fgi-radio ${params.trainingType === 'chunk' ? 'on' : ''}`} />
            <span className="fgi-opt-title">分块存储</span>
            <span className="fgi-tip" title="将文本按规则切分为多个分块后分别建立索引">
              <Icon name="info" size={13} />
            </span>
          </button>
          <button
            type="button"
            className={`fgi-optcard ${params.trainingType === 'qa' ? 'on' : ''}`}
            onClick={() => setParams((p) => ({ ...p, trainingType: 'qa' }))}
          >
            <span className={`fgi-radio ${params.trainingType === 'qa' ? 'on' : ''}`} />
            <span className="fgi-opt-title">问答对提取</span>
            <span className="fgi-tip" title="由文本理解模型将分块生成为问答对索引，替代原文分块">
              <Icon name="info" size={13} />
            </span>
          </button>
        </div>
      </div>
      {params.trainingType === 'chunk' ? (
        <>
          <div className="fgi-pgroup">
            <div className="fgi-plabel">
              分块条件
              <span
                className="fgi-tip"
                title="当原文长度超过设定值时，才会按分块规则切分为多个分块"
              >
                <Icon name="info" size={13} />
              </span>
            </div>
            <div className="fgi-row gap8">
              <div className="fgi-grow">
                <div className="fgi-selwrap">
                  <select
                    className="fgi-select fgi-select-sm"
                    value={params.triggerType}
                    aria-label="分块条件"
                    onChange={(event) =>
                      setParams((p) => ({
                        ...p,
                        triggerType: event.target.value as 'minSize' | 'forceChunk',
                      }))
                    }
                  >
                    <option value="minSize">原文长度大于</option>
                    <option value="forceChunk">强制切分</option>
                  </select>
                  <span className="sel-chev">
                    <Icon name="chevron-down" size={13} />
                  </span>
                </div>
              </div>
              <div className="fgi-condval">
                <input
                  className="fgi-input fgi-input-sm"
                  type="number"
                  min={100}
                  max={100000}
                  step={100}
                  value={params.conditionLength}
                  onChange={(event) =>
                    setParams((p) => ({
                      ...p,
                      conditionLength: Number(event.target.value) || 1000,
                    }))
                  }
                />
              </div>
            </div>
          </div>
          <div className="fgi-pgroup">
            <div className="fgi-plabel">索引增强</div>
            <div className="fgi-checkgrid">
              <label className="fgi-checkline">
                <input
                  type="checkbox"
                  checked={params.includeTitle}
                  onChange={(event) =>
                    setParams((p) => ({ ...p, includeTitle: event.target.checked }))
                  }
                />
                <span>
                  将标题加入索引
                  <span
                    className="fgi-tip"
                    title="为分块索引附加 “# 资料名称” 前缀，不修改原文分块"
                  >
                    <Icon name="info" size={13} />
                  </span>
                </span>
              </label>
              <label className="fgi-checkline">
                <input
                  type="checkbox"
                  checked={params.autoIndexes}
                  onChange={(event) =>
                    setParams((p) => ({ ...p, autoIndexes: event.target.checked }))
                  }
                />
                <span>
                  自动生成补充索引
                  <span className="fgi-tip" title="由文本理解模型为每个分块生成摘要与问题补充索引">
                    <Icon name="info" size={13} />
                  </span>
                </span>
              </label>
              <label className="fgi-checkline">
                <input
                  type="checkbox"
                  checked={params.imageIndex}
                  onChange={(event) =>
                    setParams((p) => ({ ...p, imageIndex: event.target.checked }))
                  }
                />
                <span>
                  图片自动索引
                  <span className="fgi-tip" title={IMAGE_INDEX_HINT}>
                    <Icon name="info" size={13} />
                  </span>
                </span>
              </label>
              <label className="fgi-checkline">
                <input
                  type="checkbox"
                  checked={params.customPdfParse}
                  onChange={(event) =>
                    setParams((p) => ({ ...p, customPdfParse: event.target.checked }))
                  }
                />
                <span>
                  PDF 增强解析
                  <span className="fgi-tip" title="仅对 PDF 生效：修复断词并合并被换行拆开的段落">
                    <Icon name="info" size={13} />
                  </span>
                </span>
              </label>
            </div>
          </div>
        </>
      ) : null}
      <div className="fgi-pgroup">
        <div className="fgi-plabel">分块处理参数</div>
        <div className="fgi-optstack">
          <button
            type="button"
            className={`fgi-optcard fgi-optwide ${params.chunkSettingMode === 'auto' ? 'on' : ''}`}
            onClick={() => setParams((p) => ({ ...p, chunkSettingMode: 'auto' }))}
          >
            <span className={`fgi-radio ${params.chunkSettingMode === 'auto' ? 'on' : ''}`} />
            <span className="fgi-opt-text">
              <b>默认</b>
              <small>使用系统默认的参数和规则</small>
            </span>
          </button>
          <button
            type="button"
            className={`fgi-optcard fgi-optwide ${params.chunkSettingMode === 'custom' ? 'on' : ''}`}
            onClick={() => setParams((p) => ({ ...p, chunkSettingMode: 'custom' }))}
          >
            <span className={`fgi-radio ${params.chunkSettingMode === 'custom' ? 'on' : ''}`} />
            <span className="fgi-opt-text">
              <b>自定义</b>
              <small>自定义设置数据处理规则</small>
            </span>
          </button>
        </div>
        {params.chunkSettingMode === 'custom' ? (
          <div className="fgi-custom-panel">
            <div className="fgi-cfield">
              <div className="fgi-clabel">最大分块大小（字符）</div>
              <input
                className="fgi-input fgi-input-sm"
                type="number"
                min={IMPORT_MIN_CHUNK_SIZE}
                max={IMPORT_MAX_CHUNK_SIZE}
                step={100}
                value={params.chunkSize}
                onChange={(event) =>
                  setParams((p) => ({
                    ...p,
                    chunkSize: Math.max(
                      IMPORT_MIN_CHUNK_SIZE,
                      Math.min(
                        IMPORT_MAX_CHUNK_SIZE,
                        Number(event.target.value) || IMPORT_DEFAULT_CHUNK_SIZE,
                      ),
                    ),
                  }))
                }
              />
            </div>
            <div className="fgi-cfield">
              <div className="fgi-clabel">分块重叠（字符）</div>
              <input
                className="fgi-input fgi-input-sm"
                type="number"
                min={0}
                max={400}
                step={10}
                value={params.chunkOverlap}
                onChange={(event) =>
                  setParams((p) => ({
                    ...p,
                    chunkOverlap: Math.max(0, Math.min(400, Number(event.target.value) || 0)),
                  }))
                }
              />
            </div>
            <div className="fgi-cfield">
              <div className="fgi-clabel">分块策略</div>
              <div className="fgi-selwrap">
                <select
                  className="fgi-select fgi-select-sm"
                  value={params.chunkSplitMode}
                  aria-label="分块策略"
                  onChange={(event) =>
                    setParams((p) => ({
                      ...p,
                      chunkSplitMode: event.target.value as 'auto' | 'paragraph' | 'size' | 'char',
                    }))
                  }
                >
                  <option value="auto">自动（按段落）</option>
                  <option value="paragraph">按段落</option>
                  <option value="size">按长度</option>
                  <option value="char">按分隔符</option>
                </select>
                <span className="sel-chev">
                  <Icon name="chevron-down" size={13} />
                </span>
              </div>
            </div>
            {params.chunkSplitMode === 'char' ? (
              <div className="fgi-cfield">
                <div className="fgi-clabel">分隔符</div>
                <input
                  className="fgi-input fgi-input-sm"
                  type="text"
                  maxLength={100}
                  value={params.chunkSplitter}
                  placeholder="例如：###"
                  onChange={(event) =>
                    setParams((p) => ({
                      ...p,
                      chunkSplitter: event.target.value,
                    }))
                  }
                />
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="fgi-pgroup">
          <div className="fgi-plabel">
            文本预处理规则
            <span className="fgi-tip" title="在分块前对原文做本地清洗，不改变原始存档内容">
              <Icon name="info" size={13} />
            </span>
          </div>
          <div className="fgi-checkgrid">
            <label className="fgi-checkline">
              <input
                type="checkbox"
                checked={params.preCleanSpace}
                onChange={(event) =>
                  setParams((p) => ({ ...p, preCleanSpace: event.target.checked }))
                }
              />
              <span>合并连续空格与换行</span>
            </label>
            <label className="fgi-checkline">
              <input
                type="checkbox"
                checked={params.preRemoveUrl}
                onChange={(event) =>
                  setParams((p) => ({ ...p, preRemoveUrl: event.target.checked }))
                }
              />
              <span>移除 URL 与邮箱地址</span>
            </label>
            <label className="fgi-checkline">
              <input
                type="checkbox"
                checked={params.preTrimEmpty}
                onChange={(event) =>
                  setParams((p) => ({ ...p, preTrimEmpty: event.target.checked }))
                }
              />
              <span>移除空行</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
