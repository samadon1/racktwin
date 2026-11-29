import React from 'react';
import type {
  DcimAdvisory,
  LinkedConfluenceRunbook,
  LinkedJiraIssue,
} from '../../../../src/types';
import { openExternalUrl } from '../bridge';
import { isLiveUrl } from '../ui';

const open = (url: string) => () => void openExternalUrl(url);

/** A row that is a real link when the item exists on the site, and plain text when it does not. */
const Row: React.FC<{ url: string; children: React.ReactNode }> = ({ url, children }) =>
  isLiveUrl(url) ? (
    <button type="button" className="list-item interactive" onClick={open(url)}>
      {children}
    </button>
  ) : (
    <div className="list-item">{children}</div>
  );

export const JiraList: React.FC<{ issues: LinkedJiraIssue[] }> = ({ issues }) => (
  <div className="list-group">
    {issues.length === 0 && <div className="list-item empty">No linked Jira work.</div>}
    {issues.map((i) => (
      <Row key={i.key} url={i.url}>
        <div className="item-top">
          <span className="mono item-key">
            {i.key}
            {!i.isLive && <span className="sample-tag">sample</span>}
          </span>
          <span className={`mono item-meta ${i.issueType === 'release' || i.issueType === 'hold' ? 'hot' : ''}`}>
            {i.issueType} · {i.status}
          </span>
        </div>
        <div className="item-body">{i.summary}</div>
      </Row>
    ))}
  </div>
);

export const RunbookList: React.FC<{ runbooks: LinkedConfluenceRunbook[] }> = ({ runbooks }) => (
  <div className="list-group">
    {runbooks.length === 0 && <div className="list-item empty">No linked runbooks.</div>}
    {runbooks.map((rb) => (
      <Row key={rb.id} url={rb.url}>
        <div className="item-top">
          <span className="mono item-meta accent">Confluence · {rb.oemVendor}</span>
          {!rb.isLive && <span className="sample-tag">sample</span>}
        </div>
        <div className="item-title">{rb.title}</div>
        <div className="item-body dim">{rb.excerpt}</div>
      </Row>
    ))}
  </div>
);

export const AdvisoryList: React.FC<{ advisories: DcimAdvisory[] }> = ({ advisories }) => (
  <div className="list-group">
    {advisories.length === 0 && <div className="list-item empty">No open advisories.</div>}
    {advisories.map((a) => (
      <div key={a.externalId} className="list-item">
        <div className="item-top">
          <span className="mono item-meta">
            {a.objectType} · {a.syncedToTwg ? 'in Teamwork Graph' : 'not ingested yet'}
          </span>
          <span className={`mono item-meta ${a.severity === 'critical' ? 'hot' : 'warm'}`}>
            {a.severity.toUpperCase()}
          </span>
        </div>
        <div className="item-title">{a.title}</div>
        <div className="item-body dim">{a.summary}</div>
      </div>
    ))}
  </div>
);
